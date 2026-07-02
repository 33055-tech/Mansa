# Phase 2 – Database Schema

## What was built

### PostgreSQL Schema (Prisma + PostGIS)

**Tables created:**

| Table | Purpose | Key Indexes |
|---|---|---|
| `users` | All user types (Retailer/Wholesaler/Admin) | email, phoneNumber, role+county, mtiScore |
| `retailer_profiles` | Retailer-specific fields + soft-lock state | userId, softLockActive |
| `wholesaler_profiles` | Wholesaler preferences + interest rates | userId |
| `wallets` | One wallet per user (BigInt paisa) | userId |
| `trade_credits` | Stock advance records | retailerId+status, status+dueDate |
| `settlements` | M-PESA payment records + 70/30 distribution | mpesaReceiptNumber (unique) |
| `ledger_entries` | Double-entry accounting | walletId+entryDate, idempotencyKey |
| `fees` | Facilitation fee records | tradeCreditId |
| `mti_score_history` | Full audit trail of score changes | userId+createdAt |
| `password_reset_tokens` | 30-min expiry reset links | tokenHash, expiresAt |
| `audit_logs` | Immutable action log | action+createdAt, resourceType+resourceId |
| `global_config` | Admin-managed platform settings | key (unique) |
| `daraja_webhook_logs` | Raw M-PESA webhook payloads | mpesaReceiptNumber, processed |
| `till_verifications` | KES 1 STK Push verification status | checkoutRequestId |

**PostGIS features:**
- `geography(Point, 4326)` column on `users` (managed by trigger)
- `GIST` spatial index for fast radius queries
- `find_wholesalers_near(lat, lng, km)` SQL function
- `find_retailers_near(lat, lng, km)` SQL function
- Auto-sync trigger: updating `latitude`/`longitude` updates `geolocation`

**Design decisions:**
- All monetary amounts stored as `BigInt paisa` (KES × 100) — eliminates float precision errors
- `idempotencyKey` on `ledger_entries` — prevents duplicate entries from Daraja webhook retries
- All tables in 3NF with explicit foreign keys
- Soft-delete via `deletedAt` on users (never hard-delete financial records)

### MongoDB Schemas (Mongoose)

| Collection | Purpose |
|---|---|
| `user_activities` | Search history, location history, notifications (last 100), device tokens |
| `user_profiles` | Onboarding steps, KYC documents, feature flags, UI preferences, business tags |

### Elasticsearch Indices

| Index | Fields | Purpose |
|---|---|---|
| `mti_users` | fullName, businessName, email, phone, role, county, mtiScore | Admin global search |
| `mti_trade_credits` | retailerName, wholesalerName, status, amount, mpesaReceipt | Admin trade credit search |

### Sharding Strategy

Sharding key computation (`computeShardKey`):
- **Primary**: County-based (groups geographically related users on same shard)
- **Fallback**: UUID hash (even distribution when county unknown)
- 47 shard slots (one per Kenya county)
- Ready for Citus/pg_partman integration when scaling

## Commands

```bash
# Generate Prisma client
npm --workspace=backend run db:generate

# Run migrations
npm --workspace=backend run db:migrate

# Seed database (creates admin, platform wallet, demo users)
npm --workspace=backend run db:seed

# Open Prisma Studio (visual DB browser)
npm --workspace=backend run db:studio
```

## Seeded accounts (development)

| Role | Email | Password |
|---|---|---|
| Super-Admin | admin@mti.co.ke | (from ADMIN_INITIAL_PASSWORD env var) |
| Wholesaler | wholesaler@demo.mti.co.ke | Demo@Wholesaler1 |
| Retailer (MTI 60) | retailer1@demo.mti.co.ke | Demo@Retailer1 |
| Retailer (MTI 35) | retailer2@demo.mti.co.ke | Demo@Retailer2 |
