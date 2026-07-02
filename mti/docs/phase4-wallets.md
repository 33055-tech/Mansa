# Phase 4 – Virtual Wallets & Double-Entry Ledger

## Architecture Overview

```
Every MTI financial event creates exactly TWO ledger entries:
one DEBIT and one CREDIT. The books always balance.

Example: Retailer requests KES 10,000 Stock Advance (5% interest, tier-1 fee)

  TradeCredit approved:
  ┌─────────────────────────────────────────────────────┐
  │  Wholesaler Wallet   DEBIT  KES 10,000 (PRINCIPAL)  │  ← Goods advanced
  │  Retailer Wallet     CREDIT KES 10,000 (PRINCIPAL)  │  ← Stock received
  └─────────────────────────────────────────────────────┘

  Settlement received (KES 10,559 M-PESA payment):
  ┌───────────────────────────────────────────────────────────┐
  │  Retailer Wallet      DEBIT  KES 10,559  (SETTLEMENT)     │  ← Payment out
  │  Wholesaler Wallet    CREDIT KES 10,350  (WHOLESALER 70%) │  ← Principal + 70% interest
  │  Platform Wallet      CREDIT KES   209   (PLATFORM 30%)   │  ← Fee + 30% interest
  └───────────────────────────────────────────────────────────┘
```

## Settlement Breakdown Example

| Component | Amount |
|---|---|
| Principal | KES 10,000 |
| Interest @ 5% | KES 500 |
| Facilitation Fee (Tier 1) | KES 59 |
| **Total Due** | **KES 10,559** |
| Wholesaler receives: Principal + 70% interest | KES 10,350 |
| Platform receives: Fee + 30% interest | KES 209 |
| **Check: 10,350 + 209** | **= KES 10,559** ✅ |

## Wallet Model

```typescript
Wallet {
  balancePaisa:       BigInt  // Total balance (KES × 100)
  lockedPaisa:        BigInt  // Funds reserved for active trade credits
  ledgerBalancePaisa: BigInt  // Computed from ledger (for reconciliation)
  // availablePaisa = balancePaisa - lockedPaisa (computed, never stored)
}
```

**Why paisa?** Avoids floating-point precision errors. `KES 0.01 = 1 paisa`. All arithmetic is exact integer math.

## LedgerEntry Model

```typescript
LedgerEntry {
  walletId:          UUID        // Which wallet this affects
  entryType:         DEBIT|CREDIT
  category:          LedgerCategory  // What kind of movement
  amountPaisa:       BigInt      // Always positive
  balanceAfterPaisa: BigInt      // Running balance after this entry
  idempotencyKey:    String      // SHA-256 hash – prevents duplicate entries
  tradeCreditId?:    UUID        // Linked trade credit (if applicable)
  settlementId?:     UUID        // Linked settlement (if applicable)
}
```

## LedgerCategory Values

| Category | Description |
|---|---|
| `TRADE_CREDIT_PRINCIPAL` | Stock advance principal disbursed |
| `INTEREST` | Interest portion of a credit |
| `FACILITATION_FEE` | Platform fee charged (KES 59/150/500) |
| `SETTLEMENT_PRINCIPAL` | Principal portion of settlement payment |
| `SETTLEMENT_INTEREST` | Interest portion of settlement payment |
| `WHOLESALER_INCOME` | Wholesaler's share: principal + 70% interest |
| `PLATFORM_FEE_INCOME` | Platform's share: fee + 30% interest |
| `DARAJA_FEE_ABSORPTION` | M-PESA transaction cost absorbed by platform |
| `WALLET_TRANSFER` | Internal wallet-to-wallet transfer |

## Caching Strategy

```
Redis Cache (DB 0):
  wallet:balance:{userId}   → WalletBalance   TTL: 60 s
  wallet:id:{walletId}      → Wallet          TTL: 60 s

Invalidation:
  – On every creditWallet() call
  – On every debitWallet() call
  – On lockFunds() / unlockFunds()
  – Pattern: "wallet:*:{userId}" cleared on any balance change
```

## Daraja Fee Absorption

When M-PESA charges a transaction fee (e.g. KES 5):
1. Retailer pays full amount (e.g. KES 10,559)
2. Wholesaler receives net (e.g. KES 10,354 after Daraja fee)
3. Platform absorbs the fee from Platform Revenue Wallet

```
absorbDarajaFee(platformWalletId, darajaFeePaisa, mpesaReceiptNumber)
  → DEBIT  Platform Revenue Wallet  KES 5  (DARAJA_FEE_ABSORPTION)
  → Wholesaler receives full agreed share, no deductions
```

## API Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/wallets/balance` | ✅ Any | Own wallet balance (Redis-cached) |
| GET | `/api/wallets/ledger` | ✅ Any | Own ledger (paginated, filterable) |
| GET | `/api/wallets/statement` | ✅ Any | 30-day statement with totals |
| POST | `/api/wallets/transfer` | Admin | Internal wallet transfer |
| POST | `/api/wallets/lock` | Admin | Lock user funds |
| POST | `/api/wallets/unlock` | Admin | Release locked funds |
| GET | `/api/wallets/:userId/balance` | Admin | Any user's balance |
| GET | `/api/wallets/:userId/ledger` | Admin | Any user's ledger |
| GET | `/api/wallets/:userId/reconcile` | Admin | Verify double-entry integrity |

## Reconciliation

Every wallet's `balancePaisa` must equal the net of its ledger:
```
SELECT SUM(CASE WHEN entry_type = 'CREDIT' THEN amount_paisa
                ELSE -amount_paisa END)
FROM ledger_entries
WHERE wallet_id = ?
```

Discrepancies trigger an alert and are logged as `RECONCILIATION_FAILURE`.
The scheduled reconciliation cron runs nightly (Phase 10).
