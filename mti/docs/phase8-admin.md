# Phase 8 – Admin Portal & Dynamic Configuration

## Architecture

```
Super-Admin Browser
    │
    │  Connects to Socket.io on page load
    │  JWT verified on handshake (non-admins disconnected instantly)
    ▼
┌──────────────────────────────────────────────────────────┐
│              Socket.io (Admin Namespace)                  │
│  All connected admin dashboards receive the same events   │
│                                                           │
│  Events pushed in real-time:                              │
│  • admin:audit_log       ← Every platform action         │
│  • admin:score_override  ← MTI score changed by admin    │
│  • admin:config_changed  ← Global config updated         │
│  • admin:user_suspended  ← User suspended/reinstated     │
│  • admin:settlement_completed ← M-PESA settlement done   │
│  • admin:system_alert    ← Errors, failures, outages     │
└──────────────────────────────────────────────────────────┘
    │
    │  REST API calls for data fetches
    ▼
┌──────────────────────────────────────────────────────────┐
│                   /admin-portal/* (REST)                  │
│  Auth: authenticate + requireRole(SUPER_ADMIN) on ALL    │
│  routes. 2FA recommended (enforced in Phase 3).           │
└──────────────────────────────────────────────────────────┘
```

## Admin REST Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/admin-portal/stats` | Platform-wide stats (users, credits, revenue) |
| GET | `/admin-portal/users` | Paginated user list (all filters) |
| GET | `/admin-portal/users/:id` | Full user detail + active credits + score history |
| POST | `/admin-portal/users/:id/suspend` | Suspend user (with reason) |
| POST | `/admin-portal/users/:id/reinstate` | Reinstate user (with reason) |
| POST | `/admin-portal/users/:id/override-score` | MTI score override (with reason) |
| GET | `/admin-portal/audit` | Paginated audit log (filterable) |
| GET | `/admin-portal/search?q=` | Elasticsearch global search |
| GET | `/admin-portal/config` | All global config entries |
| GET | `/admin-portal/config/:key` | Single config entry |
| PUT | `/admin-portal/config/:key` | Update single config entry |
| PUT | `/admin-portal/config` | Batch config update |

## Global Config Keys

| Key | Default | Description |
|---|---|---|
| `FACILITATION_FEE_T1` | `{"maxAmount":10000,"feePaisa":5900}` | Tier 1 fee (≤ KES 10K → KES 59) |
| `FACILITATION_FEE_T2` | `{"maxAmount":50000,"feePaisa":15000}` | Tier 2 fee (≤ KES 50K → KES 150) |
| `FACILITATION_FEE_T3` | `{"maxAmount":null,"feePaisa":50000}` | Tier 3 fee (> KES 50K → KES 500) |
| `INTEREST_SPLIT_WHOLESALER_PCT` | `"70"` | Wholesaler interest share |
| `INTEREST_SPLIT_PLATFORM_PCT` | `"30"` | Platform interest share |
| `MTI_SCORE_BASE` | `"50"` | Starting score for new retailers |
| `MTI_SCORE_ON_TIME_BONUS` | `"5"` | On-time settlement bonus |
| `MTI_SCORE_LATE_PENALTY` | `"10"` | Late settlement penalty |
| `OVERDUE_THRESHOLD_DAYS` | `"18"` | Days before soft-lock triggers |
| `DARAJA_VERIFICATION_AMOUNT_PAISA` | `"100"` | KES 1 ping amount |
| `SUPPORT_EMAIL` | `"support@mti.co.ke"` | Customer support email |
| `SUPPORT_PHONE` | `"+254700000000"` | Customer support phone |

## Admin Service Functions

### `admin.service.ts`
- `listUsers(query)` — Prisma paginated query with role/status/county/score filters
- `getUserDetail(userId)` — Full profile + active credits + wallet summary + score history
- `suspendUser(id, adminId, reason)` — Status → SUSPENDED, audit log, Socket.io broadcast
- `reinstateUser(id, adminId, reason)` — Status → ACTIVE, audit log, Socket.io broadcast
- `overrideMtiScore(id, newScore, reason, adminId)` — Score update + history record + Socket.io
- `getPlatformStats()` — Redis-cached (5 min) aggregate query across all tables
- `getAuditLogs(filters)` — Paginated, filterable by action type / actor / date range
- `searchAllUsers(query)` — Delegates to Elasticsearch `mti_users` index

### `globalConfig.service.ts`
- `getConfig<T>(key)` — Redis-cached lookup (1 hr TTL)
- `getAllConfig()` — All entries (for admin config page)
- `setConfig(input)` — Upsert + cache bust + audit log + Socket.io broadcast
- `setConfigBatch(entries, adminId)` — Transactional batch update
- `getFeeConfig()` — Typed fee tier config
- `getScoreConfig()` — Typed score delta config (base, bonus, penalty, threshold)

## Socket.io Security

```
Connection flow:
1. Client connects: io(BASE_URL, { withCredentials: true })
2. Server middleware: extracts mti_access cookie → verifyAccessToken()
3. Role check: payload.role !== 'SUPER_ADMIN' → disconnect immediately
4. On success: socket.join('admins') room
5. All broadcasts: io.to('admins').emit(event, payload)
```

Non-admin cookies are rejected at the handshake level — they never receive any events.

## Frontend Pages

| Page | Path | Description |
|---|---|---|
| Dashboard | `/admin` | Stats cards + live audit stream + quick actions |
| Users | `/admin/users` | Paginated table + suspend/reinstate/score override |
| Config | `/admin/config` | CRUD for all global config keys |
| Audit | `/admin/audit` | Full live audit log viewer with filters |

## Elasticsearch Integration

Search bar delegates to `searchUsers(query, filters)`:
```typescript
const { hits, total } = await elasticsearchClient.search({
  index: 'mti_users',
  query: {
    bool: {
      must: [{
        multi_match: {
          query,
          fields: ['fullName^2', 'businessName^2', 'email', 'phoneNumber'],
          fuzziness: 'AUTO',
        }
      }],
      filter: [/* role, county, status */],
    }
  }
});
```
