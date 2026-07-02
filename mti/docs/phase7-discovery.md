# Phase 7 – Location-Based Discovery & Geospatial APIs

## Architecture

```
Retailer's Browser (HTML5 Geolocation API)
    │
    │  navigator.geolocation.getCurrentPosition()
    ▼
useGeolocation() hook → { latitude, longitude, accuracy, error }
    │
    │  GET /api/discovery/wholesalers-near-me
    │  ?lat=-1.2864&lng=36.8172&radius=10
    ▼
[discovery.controller → discovery.service]
    │
    ├── Check Redis: "geo:wholesaler:-1.2864:36.8172:10"
    │   ├── Cache HIT → return in <1ms
    │   └── Cache MISS → PostGIS query:
    │
    │       SELECT id, business_name, county, mti_score,
    │              latitude, longitude,
    │              ST_Distance(geolocation, origin) / 1000 AS distance_km
    │       FROM users
    │       WHERE role = 'WHOLESALER'
    │         AND status = 'ACTIVE'
    │         AND geolocation IS NOT NULL
    │         AND ST_DWithin(geolocation, ST_MakePoint(lng, lat)::geography, radius_metres)
    │       ORDER BY geolocation <-> origin   ← KNN index scan (GIST)
    │       LIMIT 50
    │
    └── Store in Redis (TTL: 120 s)
    ▼
DiscoveryMap component (Leaflet)
    ├── Draws circle at user's location (radius visualisation)
    ├── Places markers for each wholesaler
    ├── Popup: business name, MTI score badge, distance, county
    └── Marker clustering (avoids overlap on dense maps)
```

## PostGIS Index Strategy

```sql
-- GIST index on users.geolocation (created in migration 0001)
CREATE INDEX idx_users_geolocation ON users USING GIST (geolocation);

-- KNN (K-Nearest Neighbour) uses the <-> distance operator
-- which PostGIS resolves with an index scan, not a full table scan
ORDER BY geolocation <-> origin
```

## Cache Key Design

```
geo:{role}:{lat.4dp}:{lng.4dp}:{radiusKm}

Example: geo:wholesaler:-1.2864:36.8172:10
         geo:retailer:-1.2864:36.8172:25

Precision: 4 decimal places ≈ 11m accuracy
           Nearby searches within 11m share a cache entry
TTL: 120 seconds (2 minutes)
```

## Discovery Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/discovery/wholesalers-near-me` | ✅ | Wholesalers within radius (PostGIS) |
| GET | `/api/discovery/retailers-near-me` | ✅ | Retailers within radius (PostGIS) |
| GET | `/api/discovery/wholesalers` | ✅ | Paginated directory (county/search filter) |
| GET | `/api/discovery/retailers` | ✅ | Paginated retailer directory |
| GET | `/api/discovery/user/:userId` | ✅ | Public profile card |
| GET | `/api/discovery/counties` | ✅ | All 47 counties (Redis-cached 1 hr) |
| GET | `/api/discovery/county-stats` | ✅ | User counts per county |
| POST | `/api/discovery/location` | ✅ | Update own GPS location |

## Query Parameters: `/wholesalers-near-me`

| Param | Type | Default | Constraints | Description |
|---|---|---|---|---|
| `lat` | float | required | -90 to 90 | Latitude |
| `lng` | float | required | -180 to 180 | Longitude |
| `radius` | float | 10 | 1–200 km | Search radius |
| `limit` | int | 50 | 1–100 | Max results |

## Frontend Components

### `DiscoveryMap.tsx`
- Leaflet map loaded via `next/dynamic` with `ssr: false`
- `useGeolocation()` hook handles browser permission request
- 4 radius presets: 5 km / 10 km / 25 km / 50 km
- Marker popups include: business name, distance, MTI score badge, county
- `fromCache` indicator shows when result is served from Redis

### `useGeolocation.ts`
- Wraps `navigator.geolocation.getCurrentPosition()`
- Returns `{ latitude, longitude, accuracy, loading, error, retry }`
- Handles permission denied, position unavailable, timeout errors
- Stores last known position in component state

### `MtiScoreBadge.tsx`
- Colour-coded by tier: Platinum / Gold / Silver / Bronze
- Sizes: `sm` / `md` / `lg`
- Shows numeric score + tier label

### `CountySelector.tsx`
- Dropdown of all 47 Kenya counties from `shared/src/types`
- `includeAll` prop for filter contexts

## Geolocation Privacy

- GPS coordinates are stored in PostgreSQL only when user explicitly updates location
- Location history is stored in MongoDB `user_activities` (last 50 points)
- Users can clear location data from their profile settings
- No passive location tracking – only on explicit "Find Near Me" action
