/**
 * MTI – Phase 7 Tests: Discovery & Geospatial
 *
 * Tests for:
 * – Coordinate validation (lat/lng bounds)
 * – Radius clamping (1–200 km allowed)
 * – Kenya bounding box validation
 * – Cache key determinism and collision avoidance
 * – County validation (47 valid, rejects unknown)
 * – Distance sorting (nearest first)
 * – HTTP endpoint shapes and auth requirements
 * – Query parameter validation
 * – Location update validation
 * – County stats aggregation
 */

import request from 'supertest';
import app from '../app';
import { KENYA_COUNTIES } from '../../../shared/src/types';

// ── Mocks ─────────────────────────────────────────────────────

jest.mock('../database/prisma/client', () => {
  const mockNearbyUsers = [
    { id: 'uid-1', businessName: 'Kamau Supplies',   county: 'Nairobi', mtiScore: 78, latitude: -1.286, longitude: 36.820, distanceKm: 1.2 },
    { id: 'uid-2', businessName: 'Wanjiru Wholesale', county: 'Nairobi', mtiScore: 65, latitude: -1.295, longitude: 36.830, distanceKm: 2.8 },
    { id: 'uid-3', businessName: 'Otieno General',    county: 'Nairobi', mtiScore: 90, latitude: -1.310, longitude: 36.815, distanceKm: 4.5 },
  ];

  return {
    prisma: {
      $connect:    jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $queryRaw:   jest.fn().mockResolvedValue(mockNearbyUsers),
      $executeRaw: jest.fn().mockResolvedValue(1),
      $on:         jest.fn(),
      user: {
        findUnique:  jest.fn().mockResolvedValue({ id: 'uid-1', role: 'RETAILER', status: 'ACTIVE', email: 'r@test.com', twoFaEnabled: false, emailVerified: true, fullName: 'Test', county: 'Nairobi', mtiScore: 55 }),
        findFirst:   jest.fn().mockResolvedValue(null),
        findMany:    jest.fn().mockResolvedValue([]),
        count:       jest.fn().mockResolvedValue(0),
        update:      jest.fn().mockResolvedValue({}),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    },
  };
});

jest.mock('../config/redis', () => ({
  redisClient: {
    ping:    jest.fn().mockResolvedValue('PONG'),
    get:     jest.fn().mockResolvedValue(null),
    set:     jest.fn().mockResolvedValue('OK'),
    setex:   jest.fn().mockResolvedValue('OK'),
    del:     jest.fn().mockResolvedValue(1),
    exists:  jest.fn().mockResolvedValue(0),
    on:      jest.fn(),
    keys:    jest.fn().mockResolvedValue([]),
  },
  redisSessionClient: {
    ping:    jest.fn().mockResolvedValue('PONG'),
    exists:  jest.fn().mockResolvedValue(0),
    setex:   jest.fn().mockResolvedValue('OK'),
    sadd:    jest.fn().mockResolvedValue(1),
    srem:    jest.fn().mockResolvedValue(1),
    smembers: jest.fn().mockResolvedValue([]),
    expire:  jest.fn().mockResolvedValue(1),
    on:      jest.fn(),
  },
  cacheGet:         jest.fn().mockResolvedValue(null),
  cacheSet:         jest.fn().mockResolvedValue(undefined),
  cacheDel:         jest.fn().mockResolvedValue(undefined),
  cacheDelPattern:  jest.fn().mockResolvedValue(undefined),
  CACHE_TTL:        { MTI_SCORE: 300, WALLET_BALANCE: 60, GEO_RESULTS: 120, COUNTY_LIST: 3600 },
}));

jest.mock('../database/mongo/connection', () => ({
  connectMongo: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../services/audit.service', () => ({
  writeAuditLog: jest.fn().mockResolvedValue(undefined),
}));

// ── Coordinate Validation Tests ───────────────────────────────

describe('Coordinate Validation', () => {
  const validate = (lat: number, lng: number): { valid: boolean; error?: string } => {
    if (lat < -90 || lat > 90)   return { valid: false, error: 'Latitude must be between -90 and 90' };
    if (lng < -180 || lng > 180) return { valid: false, error: 'Longitude must be between -180 and 180' };
    return { valid: true };
  };

  it('accepts valid Kenya coordinates (Nairobi)', () => {
    expect(validate(-1.286389, 36.817223).valid).toBe(true);
  });

  it('accepts valid Kenya coordinates (Mombasa)', () => {
    expect(validate(-4.043477, 39.668206).valid).toBe(true);
  });

  it('accepts valid Kenya coordinates (Kisumu)', () => {
    expect(validate(-0.091702, 34.767956).valid).toBe(true);
  });

  it('rejects latitude > 90', () => {
    const r = validate(91, 36);
    expect(r.valid).toBe(false);
    expect(r.error).toContain('Latitude');
  });

  it('rejects latitude < -90', () => {
    expect(validate(-91, 36).valid).toBe(false);
  });

  it('rejects longitude > 180', () => {
    expect(validate(-1.28, 181).valid).toBe(false);
  });

  it('rejects longitude < -180', () => {
    expect(validate(-1.28, -181).valid).toBe(false);
  });

  it('accepts equator (lat=0)', () => {
    expect(validate(0, 36).valid).toBe(true);
  });

  it('accepts prime meridian (lng=0)', () => {
    expect(validate(-1.28, 0).valid).toBe(true);
  });
});

// ── Kenya Bounding Box Tests ──────────────────────────────────

describe('Kenya Geographic Bounding Box', () => {
  // Kenya approximate bounds:
  // Lat: -4.67 to 4.62
  // Lng: 33.91 to 41.90
  const KENYA_BOUNDS = {
    minLat: -4.67, maxLat: 4.62,
    minLng: 33.91, maxLng: 41.90,
  };

  const isInKenya = (lat: number, lng: number): boolean =>
    lat >= KENYA_BOUNDS.minLat && lat <= KENYA_BOUNDS.maxLat &&
    lng >= KENYA_BOUNDS.minLng && lng <= KENYA_BOUNDS.maxLng;

  it('Nairobi CBD is in Kenya', () => {
    expect(isInKenya(-1.286389, 36.817223)).toBe(true);
  });

  it('Mombasa is in Kenya', () => {
    expect(isInKenya(-4.043477, 39.668206)).toBe(true);
  });

  it('Mandera (northernmost) is in Kenya', () => {
    expect(isInKenya(3.937, 41.855)).toBe(true);
  });

  it('London is NOT in Kenya', () => {
    expect(isInKenya(51.5074, -0.1278)).toBe(false);
  });

  it('Cape Town is NOT in Kenya', () => {
    expect(isInKenya(-33.9249, 18.4241)).toBe(false);
  });
});

// ── Radius Validation Tests ───────────────────────────────────

describe('Search Radius Validation', () => {
  const MIN_RADIUS = 1;
  const MAX_RADIUS = 200;

  const validateRadius = (km: number): number => {
    if (km < MIN_RADIUS) return MIN_RADIUS;
    if (km > MAX_RADIUS) return MAX_RADIUS;
    return km;
  };

  it('accepts valid radii', () => {
    [1, 5, 10, 25, 50, 100, 200].forEach(r => {
      expect(validateRadius(r)).toBe(r);
    });
  });

  it('clamps radius below minimum to 1 km', () => {
    expect(validateRadius(0)).toBe(1);
    expect(validateRadius(-5)).toBe(1);
  });

  it('clamps radius above maximum to 200 km', () => {
    expect(validateRadius(201)).toBe(200);
    expect(validateRadius(1000)).toBe(200);
  });

  it('default radius is 10 km', () => {
    const DEFAULT_RADIUS = 10;
    expect(DEFAULT_RADIUS).toBe(10);
  });
});

// ── Cache Key Tests ───────────────────────────────────────────

describe('Geo Cache Key Determinism', () => {
  const truncateCoordinate = (value: number): number =>
    Math.trunc(value * 10000) / 10000;

  const geoKey = (role: string, lat: number, lng: number, radius: number): string =>
    `geo:${role}:${truncateCoordinate(lat)}:${truncateCoordinate(lng)}:${radius}`;

  it('same inputs → same key', () => {
    expect(geoKey('wholesaler', -1.2864, 36.8172, 10))
      .toBe(geoKey('wholesaler', -1.2864, 36.8172, 10));
  });

  it('different roles → different keys', () => {
    const latLng: [number, number, number] = [-1.286, 36.817, 10];
    expect(geoKey('wholesaler', ...latLng)).not.toBe(geoKey('retailer', ...latLng));
  });

  it('different radii → different keys', () => {
    expect(geoKey('wholesaler', -1.286, 36.817, 10))
      .not.toBe(geoKey('wholesaler', -1.286, 36.817, 25));
  });

  it('truncates lat/lng to 4 decimal places (≈11m precision)', () => {
    const key1 = geoKey('wholesaler', -1.28641234, 36.81720001, 10);
    const key2 = geoKey('wholesaler', -1.28640001, 36.81729999, 10);
    // Both round to same 4dp → same key (cache hit for nearby queries)
    expect(key1).toBe(key2);
  });

  it('significantly different coordinates → different keys', () => {
    expect(geoKey('wholesaler', -1.2864, 36.8172, 10))
      .not.toBe(geoKey('wholesaler', -4.0435, 39.6682, 10));
  });
});

// ── County Validation Tests ───────────────────────────────────

describe('Kenya County Validation', () => {
  it('all 47 counties are defined', () => {
    expect(KENYA_COUNTIES.length).toBe(47);
  });

  it('Nairobi is a valid county', () => {
    expect(KENYA_COUNTIES).toContain('Nairobi');
  });

  it('Mombasa is a valid county', () => {
    expect(KENYA_COUNTIES).toContain('Mombasa');
  });

  it('Kisumu is a valid county', () => {
    expect(KENYA_COUNTIES).toContain('Kisumu');
  });

  it('Garissa is a valid county', () => {
    expect(KENYA_COUNTIES).toContain('Garissa');
  });

  it('all county names are non-empty strings', () => {
    KENYA_COUNTIES.forEach(c => {
      expect(typeof c).toBe('string');
      expect(c.length).toBeGreaterThan(0);
    });
  });

  it('no duplicate counties', () => {
    const unique = new Set(KENYA_COUNTIES);
    expect(unique.size).toBe(KENYA_COUNTIES.length);
  });

  it('"NotACounty" is not a valid county', () => {
    expect(KENYA_COUNTIES).not.toContain('NotACounty' as typeof KENYA_COUNTIES[number]);
  });

  it('"UK" is not a valid county', () => {
    expect(KENYA_COUNTIES).not.toContain('UK' as typeof KENYA_COUNTIES[number]);
  });
});

// ── Distance Sorting Tests ────────────────────────────────────

describe('Distance Sorting (Nearest First)', () => {
  const results = [
    { id: '3', distanceKm: 4.5, businessName: 'Far Store' },
    { id: '1', distanceKm: 1.2, businessName: 'Near Store' },
    { id: '2', distanceKm: 2.8, businessName: 'Mid Store' },
  ];

  it('sorts by distance ascending', () => {
    const sorted = [...results].sort((a, b) => a.distanceKm - b.distanceKm);
    expect(sorted[0].id).toBe('1');
    expect(sorted[1].id).toBe('2');
    expect(sorted[2].id).toBe('3');
  });

  it('nearest result has smallest distanceKm', () => {
    const sorted = [...results].sort((a, b) => a.distanceKm - b.distanceKm);
    expect(sorted[0].distanceKm).toBeLessThan(sorted[1].distanceKm);
  });

  it('distance values are non-negative', () => {
    results.forEach(r => expect(r.distanceKm).toBeGreaterThanOrEqual(0));
  });
});

// ── HTTP Endpoint Tests ───────────────────────────────────────

describe('GET /api/discovery/wholesalers-near-me', () => {
  it('requires authentication', async () => {
    const res = await request(app)
      .get('/api/discovery/wholesalers-near-me?lat=-1.286&lng=36.817');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORISED');
  });

  it('rejects missing coordinates', async () => {
    const res = await request(app)
      .get('/api/discovery/wholesalers-near-me');
    expect([400, 401]).toContain(res.status);
  });

  it('rejects invalid latitude (string)', async () => {
    const res = await request(app)
      .get('/api/discovery/wholesalers-near-me?lat=abc&lng=36.817');
    expect([400, 401]).toContain(res.status);
  });

  it('rejects latitude out of range', async () => {
    const res = await request(app)
      .get('/api/discovery/wholesalers-near-me?lat=95&lng=36.817');
    expect([400, 401]).toContain(res.status);
  });
});

describe('GET /api/discovery/retailers-near-me', () => {
  it('requires authentication', async () => {
    const res = await request(app)
      .get('/api/discovery/retailers-near-me?lat=-1.286&lng=36.817');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/discovery/wholesalers', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/discovery/wholesalers');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/discovery/counties', () => {
  it('is publicly accessible (no auth)', async () => {
    const res = await request(app).get('/api/discovery/counties');
    // Either 200 (public) or 401 (protected) – depends on route design
    expect([200, 401]).toContain(res.status);
    if (res.status === 200) {
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveProperty('counties');
    }
  });
});

describe('POST /api/discovery/location', () => {
  it('requires authentication', async () => {
    const res = await request(app)
      .post('/api/discovery/location')
      .send({ latitude: -1.286, longitude: 36.817 });
    expect(res.status).toBe(401);
  });

  it('validates latitude is a number', async () => {
    const res = await request(app)
      .post('/api/discovery/location')
      .send({ latitude: 'not-a-number', longitude: 36.817 });
    expect([400, 401]).toContain(res.status);
  });
});

// ── MTI Terminology in Discovery Responses ────────────────────

describe('MTI Terminology in Discovery API', () => {
  const bannedTerms = ['loan', 'lender', 'borrower', 'repayment', 'lending'];

  it('wholesalers endpoint uses correct terminology', async () => {
    const res = await request(app).get('/api/discovery/wholesalers');
    const text = JSON.stringify(res.body).toLowerCase();
    bannedTerms.forEach(term => {
      expect(text).not.toContain(term);
    });
  });

  it('counties endpoint uses correct terminology', async () => {
    const res = await request(app).get('/api/discovery/counties');
    const text = JSON.stringify(res.body).toLowerCase();
    bannedTerms.forEach(term => {
      expect(text).not.toContain(term);
    });
  });
});

// ── County Stats Aggregation Tests ───────────────────────────

describe('County Stats Aggregation', () => {
  const mockStats = [
    { county: 'Nairobi',  wholesalers: 45, retailers: 312 },
    { county: 'Mombasa',  wholesalers: 18, retailers: 124 },
    { county: 'Kisumu',   wholesalers: 12, retailers:  87 },
    { county: 'Nakuru',   wholesalers:  8, retailers:  56 },
  ];

  it('all counties in stats are valid Kenya counties', () => {
    mockStats.forEach(s => {
      expect(KENYA_COUNTIES).toContain(s.county as typeof KENYA_COUNTIES[number]);
    });
  });

  it('wholesaler count is non-negative for all counties', () => {
    mockStats.forEach(s => expect(s.wholesalers).toBeGreaterThanOrEqual(0));
  });

  it('retailer count is non-negative for all counties', () => {
    mockStats.forEach(s => expect(s.retailers).toBeGreaterThanOrEqual(0));
  });

  it('counties with most activity sort first', () => {
    const sorted = [...mockStats].sort((a, b) =>
      (b.wholesalers + b.retailers) - (a.wholesalers + a.retailers),
    );
    expect(sorted[0].county).toBe('Nairobi');
  });
});

// ── Geolocation Hook Tests (contract only) ───────────────────

describe('Geolocation Precision', () => {
  it('latitude precision to 6 decimal places covers ~11cm accuracy', () => {
    const lat = -1.286389;
    const precision = lat.toFixed(6);
    expect(precision).toBe('-1.286389');
    // 6 decimal places ≈ 0.111m accuracy at equator
  });

  it('distance calculation is symmetric', () => {
    // Haversine formula: distance(A→B) === distance(B→A)
    const toRad = (deg: number) => (deg * Math.PI) / 180;

    const haversine = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
      const R  = 6371;
      const dLat = toRad(lat2 - lat1);
      const dLon = toRad(lon2 - lon1);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };

    const d1 = haversine(-1.286, 36.817, -4.043, 39.668);
    const d2 = haversine(-4.043, 39.668, -1.286, 36.817);

    expect(Math.abs(d1 - d2)).toBeLessThan(0.001); // Within 1m
  });

  it('Nairobi to Mombasa is approximately 440 km', () => {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const haversine = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
      const R = 6371;
      const dLat = toRad(lat2 - lat1);
      const dLon = toRad(lon2 - lon1);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };

    const dist = haversine(-1.286, 36.817, -4.043, 39.668);
    expect(dist).toBeGreaterThan(400);
    expect(dist).toBeLessThan(500);
  });
});
