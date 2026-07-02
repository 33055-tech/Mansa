# Phase 9 – Frontend UI: Dashboards & Trade Credit Flows

## Page Map

```
/                          → Home (redirect if logged in)
/login                     → Email + password + 2FA TOTP
/register                  → Retailer or Wholesaler self-registration
/forgot-password           → Request 30-min reset link
/discovery                 → Map with "Find Near Me"
/wholesalers               → Public wholesaler directory

/dashboard                 → Retailer dashboard (score, balance, active credits)
/dashboard/credits         → All stock advances (filterable by status)
/dashboard/credits/request → New stock advance request form
/dashboard/settlements     → Settlement history with 70/30 breakdown
/dashboard/wallet          → Balance + ledger + M-PESA verification
/dashboard/profile         → Profile, password, 2FA, location

/dashboard/wholesaler      → Wholesaler dashboard (pending + active credits)
/dashboard/requests        → Approve / decline incoming requests

/admin                     → Admin dashboard (stats + live audit)
/admin/users               → User management (suspend, reinstate, score override)
/admin/config              → Global config CRUD
/admin/audit               → Live audit log stream
```

## Auth Flow

```
Login (POST /api/auth/login)
  ├── Success          → set HttpOnly cookies → redirect by role
  ├── 2FA Required     → 202 { requiresTwoFa, userId }
  │    └── Enter TOTP → POST again with totpCode → success
  └── Error            → show inline message (never stack trace)

Session Hydration (on every page load)
  → AuthContext mounts → GET /api/auth/me
  → If 401 → try POST /api/auth/refresh (refresh cookie)
  → If still 401 → redirect to /login
  → If 200 → set user in context
```

## Role Guards

```typescript
// useRequireRole(['RETAILER']) → redirects wholesalers and admins
// useRequireRole(['WHOLESALER']) → redirects retailers
// useRequireRole(['RETAILER', 'WHOLESALER']) → redirects admins
```

Implemented in `AuthContext.useRequireRole()`:
- During hydration: show loading spinner
- After hydration: if wrong role → `router.replace(correctDashboard)`
- If not logged in → `router.replace('/login')`

## STK Push Payment Flow (Retailer Dashboard)

```
1. User clicks "Pay via M-PESA" on an ACTIVE credit
2. POST /api/daraja/pay { tradeCreditId } → { checkoutRequestId }
3. M-PESA STK Push appears on retailer's phone
4. Frontend polls GET /api/daraja/status/:checkoutRequestId every 4 s
5. resultCode 0  → toast success → reload credits
6. resultCode !0 → toast error
7. Timeout after 90 s → stop polling
```

## Mobile-First Design

All pages are designed mobile-first:
- Touch targets ≥ 44px (accessible tapping)
- Bottom navigation on mobile screens (via `DashboardLayout`)
- Sidebar on desktop (≥ sm breakpoint)
- No horizontal overflow on any screen size
- `overflow-x-auto` on tables with many columns
- Large font-mono display for M-PESA codes and amounts

## Component Architecture

```
DashboardLayout
  ├── Sidebar (desktop) / BottomNav (mobile)
  │     ├── Role-filtered nav items (NAV_ITEMS config)
  │     ├── User avatar + name + MTI badge
  │     └── Logout button
  └── <children> (page content)

MtiScoreBadge
  ├── score prop → tier (bronze/silver/gold/platinum)
  ├── size prop  → sm / md / lg
  └── Colour classes from globals.css (.mti-score-*)

CountySelector
  └── All 47 counties from shared/src/types/index.ts

DiscoveryMap (next/dynamic, ssr: false)
  ├── Leaflet map container
  ├── User location marker (blue dot)
  ├── Radius circle overlay
  └── Wholesaler/Retailer markers with popup cards
```

## Key Components

| File | Lines | Purpose |
|---|---|---|
| `DashboardLayout.tsx` | 247 | Sidebar + bottom nav, role-aware |
| `AuthContext.tsx` | 118 | Session hydration, role guards |
| `MtiScoreBadge.tsx` | 99 | Score badge (4 colour tiers) |
| `DiscoveryMap.tsx` | 373 | Leaflet map with geo search |
| `CountySelector.tsx` | 45 | 47-county dropdown |
| `api.ts` | ~250 | Typed API client (all endpoints) |
| `useGeolocation.ts` | 130 | HTML5 GPS hook |

## API Client Pattern

```typescript
// All API calls go through the typed api client
// Errors are thrown as ApiError (with status code)

try {
  const balance = await walletApi.balance();
  setBalance(balance);
} catch (err) {
  // err instanceof ApiError
  toast.error(err.message); // User-friendly message from server
}
```

The `api.ts` client automatically:
- Sets `credentials: 'include'` (sends HttpOnly cookies)
- Parses JSON responses
- Throws `ApiError` for non-2xx responses
- Reads `res.body.message` for the error message
