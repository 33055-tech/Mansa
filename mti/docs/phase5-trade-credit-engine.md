# Phase 5 – Trade Credit Engine

## Core Logic Flow

```
Retailer                   MTI Platform              Wholesaler
    │                           │                         │
    │  POST /trade-credits       │                         │
    │  { wholesalerId,          │                         │
    │    goodsValueKes,         │                         │
    │    interestRatePct,       │                         │
    │    creditPeriodDays }     │                         │
    │──────────────────────────►│                         │
    │                           │ 1. Check soft-lock      │
    │                           │ 2. Check capacity        │
    │                           │    (score → max)         │
    │                           │ 3. Calc fee + interest   │
    │                           │ 4. Save PENDING credit   │
    │◄──────────────────────────│                         │
    │  202 { tradeCreditId }    │                         │
    │                           │ Notify wholesaler ──────►│
    │                           │                         │
    │                           │  PATCH /:id/approve ◄───│
    │                           │  1. Update status ACTIVE │
    │                           │  2. Lock retailer funds  │
    │                           │  3. Set due date         │
    │                           │  4. Update active count  │
    │◄──────────────────────────│                         │
    │  Stock Advance approved   │                         │
```

## MTI Scoring System

```
Base Score:    50  (all new retailers start here)
On-time +5:    Settled before or on due date
Late -10:      Any settlement received >18 days after due date
Range:         0 – 100 (clamped)
```

### Score → Capacity Matrix

| Score | Max Active Credits | Tier |
|---|---|---|
| 0–40 | 1 | Bronze |
| 41–70 | 3 | Silver |
| 71–90 | 6 | Gold |
| 91–100 | 10 | Platinum |

### Soft-Lock Rule
If **any** active trade credit is **>18 days** past its due date:
- All new credit requests are blocked
- `retailer_profiles.softLockActive = true`
- `retailer_profiles.softLockSince = timestamp`
- Releases automatically when all overdue credits are settled

## Fee Structure

```
Facilitation Fee (one-time, per credit):
  Goods value ≤ KES 10,000  → KES 59
  Goods value ≤ KES 50,000  → KES 150
  Goods value  > KES 50,000 → KES 500

Interest (agreed at time of request, 1%–15%):
  Computed as: principalKes × interestRatePct / 100
  Stored as BigInt paisa (no float arithmetic)
```

## Settlement Distribution

```
On M-PESA settlement receipt:

  totalDue = principal + interest + facilitationFee

  wholesalerShare = principal + (interest × 70%)
  platformShare   = facilitationFee + (interest × 30%)

  wholesalerShare + platformShare = totalDue  ← INVARIANT
```

## Score History Audit Trail

Every score change writes to `mti_score_history`:
```
{
  userId,
  scoreBefore,
  scoreAfter,
  delta,           // +5 or -10 (or admin override)
  reason,          // 'ON_TIME_SETTLEMENT' | 'LATE_SETTLEMENT' | 'ADMIN_OVERRIDE'
  tradeCreditId,   // The credit that triggered the change
  adminId,         // Set only for admin overrides
}
```

## API Endpoints

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/trade-credits/fee-quote` | Any | Preview fee + interest |
| POST | `/api/trade-credits` | Retailer | Request stock advance |
| GET | `/api/trade-credits` | Any | My credits (role-filtered) |
| GET | `/api/trade-credits/capacity` | Retailer | Score + capacity check |
| GET | `/api/trade-credits/score` | Retailer | MTI score + history |
| GET | `/api/trade-credits/:id` | Owner | Credit detail + breakdown |
| PATCH | `/api/trade-credits/:id/approve` | Wholesaler | Approve & disburse |
| PATCH | `/api/trade-credits/:id/decline` | Wholesaler | Decline with reason |
| DELETE | `/api/trade-credits/:id` | Retailer | Cancel PENDING credit |

## Overdue Cron Job

Runs every 4 hours (Phase 10):
```typescript
flagOverdueTradeCredits()
  → SELECT all ACTIVE credits where dueDate < now - 18 days
  → Update status = OVERDUE
  → activateSoftLock(retailerId)
  → applyLatePenalty(retailerId)
  → writeAuditLog(TRADE_CREDIT_OVERDUE_FLAGGED)
```
