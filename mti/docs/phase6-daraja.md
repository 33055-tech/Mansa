# Phase 6 – Daraja (M-PESA) Integration & Webhooks

## Architecture Overview

```
Retailer App          MTI Backend           Safaricom Daraja
    │                      │                       │
    │ POST /daraja/pay      │                       │
    │──────────────────────►│                       │
    │                       │ GET /oauth/generate   │
    │                       │──────────────────────►│
    │                       │ ◄── access_token ─────│
    │                       │ (cached in Redis 1hr) │
    │                       │                       │
    │                       │ POST /stkpush         │
    │                       │──────────────────────►│
    │                       │◄── CheckoutRequestID ─│
    │◄── 200 (prompt sent) ─│                       │
    │                       │  [Retailer sees STK   │
    │                       │   prompt on phone]    │
    │ [Retailer enters PIN] │                       │
    │                       │◄──── STK Callback ────│
    │                       │ POST /stk-callback    │
    │                       │ 200 ACK immediately   │
    │                       │ [async processing]    │
    │                       │                       │
    │                       │ Reconcile to credit   │
    │                       │ distributeSettlement()│
    │                       │ applyScoreDelta()     │
    │                       │ Update status=SETTLED │
```

## Verification Flow (Till/Pochi)

```
1. Wholesaler registers Till number in profile
2. POST /api/daraja/verify-till { tillNumber }
   → Creates TillVerification record
   → Calls initiateStkPush(phone, 1, 'MTI-VERIFY', ...)
   → Returns checkoutRequestId

3. Customer accepts KES 1 M-PESA prompt on their phone

4. Safaricom calls POST /api/webhooks/daraja/stk-callback
   → Looks up TillVerification by checkoutRequestId
   → Sets verified=true, verifiedAt=now
   → Updates users.tillVerified=true
   → Writes audit log: TILL_VERIFIED

5. GET /api/daraja/verify-status → verified: true
```

## Idempotency Strategy

Every Daraja webhook:
1. Receives payload → writes to `daraja_webhook_logs` (processed=false)
2. Checks if `mpesaReceiptNumber` already exists in `settlements` table
3. If duplicate → log warning and return (no re-processing)
4. On success → sets `processed=true`, `processedAt=now`
5. On error → sets `processingError`, leaves `processed=false` for retry

```sql
-- Fast duplicate check on every C2B confirmation
SELECT id FROM daraja_webhook_logs
WHERE mpesa_receipt_number = $1
  AND webhook_type = 'C2B_CONFIRMATION'
  AND processed = true
LIMIT 1;
```

## Settlement Detection Order

When a C2B payment arrives, MTI looks for the matching trade credit:

1. **BillRefNumber as UUID** – most reliable; retailer passes trade credit ID as account reference
2. **Phone + ACTIVE status** – fallback; finds oldest active credit for this phone number
3. **No match** – log warning, accept payment (money is held), manual reconciliation

## Response Times

| Endpoint | Daraja Timeout | MTI Strategy |
|---|---|---|
| `/stk-callback` | None | Respond 200 → process async |
| `/c2b-validation` | 8 seconds | Respond immediately (always Accept) |
| `/c2b-confirmation` | 8 seconds | Respond 200 → process async |
| `/b2c-result` | None | Respond 200 → process async |

## Daraja Fee Absorption

```
M-PESA charges a transaction fee on every payment.
MTI absorbs this from the Platform Revenue Wallet so that:
  – Retailer pays exactly totalDue (no hidden fees)
  – Wholesaler receives their full agreed share

absorbDarajaFee(platformWalletId, darajaFeePaisa)
  → DEBIT Platform Revenue Wallet (DARAJA_FEE_ABSORPTION)
```

## Error Handling

| Scenario | Behaviour |
|---|---|
| OAuth token expired | Re-fetches from Daraja, caches new token |
| STK Push fails (network) | `AppError` with `PAYMENT_FAILED` code, logged |
| Webhook processing fails | `processingError` written to `daraja_webhook_logs` |
| Duplicate receipt | Silent skip, logged as warning |
| No matching credit | Logged as warning, payment held |
| Safaricom 500 error | Retry with exponential back-off |

## API Endpoints

### Outbound (User-initiated)

| Method | Path | Role | Description |
|---|---|---|---|
| POST | `/api/daraja/verify-till` | Wholesaler | Verify Till number |
| POST | `/api/daraja/verify-pochi` | Any | Verify Pochi number |
| POST | `/api/daraja/pay` | Retailer | Initiate settlement STK Push |
| GET | `/api/daraja/verify-status` | Any | Poll verification status |

### Inbound (Safaricom callbacks – public)

| Method | Path | Description |
|---|---|---|
| POST | `/api/webhooks/daraja/stk-callback` | STK Push result |
| POST | `/api/webhooks/daraja/c2b-validation` | Pre-payment validation |
| POST | `/api/webhooks/daraja/c2b-confirmation` | Payment confirmed |
| POST | `/api/webhooks/daraja/b2c-result` | Payout result |
| POST | `/api/webhooks/daraja/b2c-timeout` | Payout timeout |
