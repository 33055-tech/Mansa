/**
 * MTI – Discovery Service
 *
 * Powers all "Find Near Me" and directory features:
 * – findWholesalersNear()   – PostGIS ST_DWithin, sorted by distance
 * – findRetailersNear()     – Wholesaler's nearby retailers
 * – getWholesalerDirectory() – Paginated county-filtered listing
 * – getRetailerDirectory()   – Admin/wholesaler view of all retailers
 * – getPublicUserProfile()   – Public profile for directory cards
 * – updateUserLocation()     – Saves lat/lng + syncs PostGIS geography column
 *
 * All geospatial results are cached in Redis (2-min TTL).
 * Cache keys encode the query parameters so different searches
 * don't collide.
 */

import { prisma } from '../database/prisma/client';
import {
  findWholesalersNear as pgFindWholesalersNear,
  findRetailersNear  as pgFindRetailersNear,
  updateUserGeolocation,
  NearbyUser,
} from '../database/dbUtils';
import { cacheGet, cacheSet, cacheDel, CACHE_TTL } from '../config/redis';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { logger } from '../config/logger';
import { UserRole, UserStatus } from '@prisma/client';
import { KENYA_COUNTIES } from '../../shared/src/types';

// ── Types ─────────────────────────────────────────────────────

export interface GeoQueryInput {
  latitude:  number;
  longitude: number;
  radiusKm?: number;   // Default: 10 km
  limit?:    number;   // Default: 50
}

export interface NearbyResult {
  users:      NearbyUser[];
  total:      number;
  radiusKm:   number;
  queryTime:  number;   // ms
  fromCache:  boolean;
}

export interface DirectoryQuery {
  county?:   string;
  page?:     number;
  limit?:    number;
  minScore?: number;
  search?:   string;
}

export interface DirectoryUser {
  id:           string;
  businessName: string;
  county:       string;
  subCounty?:   string | null;
  mtiScore:     number;
  latitude?:    number | null;
  longitude?:   number | null;
  tillVerified: boolean;
  createdAt:    Date;
}

export interface DirectoryResult {
  users:      DirectoryUser[];
  total:      number;
  page:       number;
  limit:      number;
  totalPages: number;
}

export interface PublicProfile {
  id:           string;
  businessName: string;
  fullName:     string;
  county:       string;
  subCounty?:   string | null;
  ward?:        string | null;
  role:         UserRole;
  mtiScore:     number;
  latitude?:    number | null;
  longitude?:   number | null;
  tillVerified: boolean;
  memberSince:  Date;
}

// ── Cache key builders ────────────────────────────────────────

const truncateCoordinate = (value: number): number =>
  Math.trunc(value * 10000) / 10000;

const geoKey = (role: string, lat: number, lng: number, radius: number): string =>
  `geo:${role}:${truncateCoordinate(lat)}:${truncateCoordinate(lng)}:${radius}`;

const dirKey = (role: string, county: string, page: number, limit: number, search = ''): string =>
  `dir:${role}:${county}:${page}:${limit}:${search.toLowerCase().slice(0, 20)}`;

// ── Geospatial Queries ────────────────────────────────────────

/**
 * Find wholesalers within a radius of the given coordinates.
 * Uses PostGIS ST_DWithin (GIST index) – extremely fast even at scale.
 * Results cached in Redis for 2 minutes.
 */
export const findWholesalersNear = async (
  input: GeoQueryInput,
): Promise<NearbyResult> => {
  const { latitude, longitude, radiusKm = 10, limit = 50 } = input;
  const start = Date.now();

  validateCoordinates(latitude, longitude);

  const cacheKey = geoKey('wholesaler', latitude, longitude, radiusKm);
  const cached   = await cacheGet<NearbyUser[]>(cacheKey);

  if (cached) {
    logger.debug({ cacheKey, count: cached.length }, 'Geo cache hit: wholesalers');
    return {
      users:     cached.slice(0, limit),
      total:     cached.length,
      radiusKm,
      queryTime: Date.now() - start,
      fromCache: true,
    };
  }

  const results = await pgFindWholesalersNear(latitude, longitude, radiusKm);

  await cacheSet(cacheKey, results, CACHE_TTL.GEO_RESULTS);

  logger.info(
    { latitude, longitude, radiusKm, count: results.length },
    'PostGIS wholesaler search completed',
  );

  return {
    users:     results.slice(0, limit),
    total:     results.length,
    radiusKm,
    queryTime: Date.now() - start,
    fromCache: false,
  };
};

/**
 * Find retailers within a radius of the given coordinates.
 * Used by wholesalers to discover potential clients.
 */
export const findRetailersNear = async (
  input: GeoQueryInput,
): Promise<NearbyResult> => {
  const { latitude, longitude, radiusKm = 10, limit = 100 } = input;
  const start = Date.now();

  validateCoordinates(latitude, longitude);

  const cacheKey = geoKey('retailer', latitude, longitude, radiusKm);
  const cached   = await cacheGet<NearbyUser[]>(cacheKey);

  if (cached) {
    return {
      users:     cached.slice(0, limit),
      total:     cached.length,
      radiusKm,
      queryTime: Date.now() - start,
      fromCache: true,
    };
  }

  const results = await pgFindRetailersNear(latitude, longitude, radiusKm);

  await cacheSet(cacheKey, results, CACHE_TTL.GEO_RESULTS);

  return {
    users:     results.slice(0, limit),
    total:     results.length,
    radiusKm,
    queryTime: Date.now() - start,
    fromCache: false,
  };
};

// ── Directory Listings ────────────────────────────────────────

/**
 * Paginated directory of ACTIVE wholesalers.
 * Open to all authenticated users – no approval needed.
 * Filterable by county, minimum MTI score, and search term.
 */
export const getWholesalerDirectory = async (
  query: DirectoryQuery,
): Promise<DirectoryResult> => {
  const { county, page = 1, limit = 20, minScore = 0, search = '' } = query;

  if (county && !KENYA_COUNTIES.includes(county as typeof KENYA_COUNTIES[number])) {
    throw new AppError(
      `'${county}' is not a valid Kenya county.`,
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }

  const cacheKey = dirKey('wholesaler', county ?? 'all', page, limit, search);
  const cached   = await cacheGet<DirectoryResult>(cacheKey);
  if (cached) return cached;

  const skip = (page - 1) * limit;

  const where = {
    role:     UserRole.WHOLESALER,
    status:   UserStatus.ACTIVE,
    mtiScore: { gte: minScore },
    deletedAt: null,
    ...(county && { county }),
    ...(search && {
      OR: [
        { businessName: { contains: search, mode: 'insensitive' as const } },
        { fullName:     { contains: search, mode: 'insensitive' as const } },
        { county:       { contains: search, mode: 'insensitive' as const } },
      ],
    }),
  };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take:    limit,
      orderBy: [{ mtiScore: 'desc' }, { businessName: 'asc' }],
      select: {
        id:           true,
        businessName: true,
        county:       true,
        subCounty:    true,
        mtiScore:     true,
        latitude:     true,
        longitude:    true,
        tillVerified: true,
        createdAt:    true,
      },
    }),
    prisma.user.count({ where }),
  ]);

  const result: DirectoryResult = {
    users,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };

  await cacheSet(cacheKey, result, CACHE_TTL.GEO_RESULTS);
  return result;
};

/**
 * Paginated directory of ACTIVE retailers.
 * Visible to wholesalers and admins – includes MTI score and capacity.
 */
export const getRetailerDirectory = async (
  query: DirectoryQuery,
): Promise<DirectoryResult> => {
  const { county, page = 1, limit = 20, minScore = 0, search = '' } = query;

  if (county && !KENYA_COUNTIES.includes(county as typeof KENYA_COUNTIES[number])) {
    throw new AppError(
      `'${county}' is not a valid Kenya county.`,
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }

  const cacheKey = dirKey('retailer', county ?? 'all', page, limit, search);
  const cached   = await cacheGet<DirectoryResult>(cacheKey);
  if (cached) return cached;

  const skip = (page - 1) * limit;

  const where = {
    role:      UserRole.RETAILER,
    status:    UserStatus.ACTIVE,
    mtiScore:  { gte: minScore },
    deletedAt: null,
    ...(county && { county }),
    ...(search && {
      OR: [
        { businessName: { contains: search, mode: 'insensitive' as const } },
        { fullName:     { contains: search, mode: 'insensitive' as const } },
      ],
    }),
  };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take:    limit,
      orderBy: [{ mtiScore: 'desc' }, { businessName: 'asc' }],
      select: {
        id:           true,
        businessName: true,
        county:       true,
        subCounty:    true,
        mtiScore:     true,
        latitude:     true,
        longitude:    true,
        tillVerified: true,
        createdAt:    true,
      },
    }),
    prisma.user.count({ where }),
  ]);

  const result: DirectoryResult = {
    users,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };

  await cacheSet(cacheKey, result, CACHE_TTL.GEO_RESULTS);
  return result;
};

// ── Public Profile ────────────────────────────────────────────

/**
 * Get a user's public profile for directory cards.
 * Returns only safe fields — no email, phone, or financial data.
 * MTI score and capacity ARE public by design (wholesalers need this).
 */
export const getPublicProfile = async (userId: string): Promise<PublicProfile> => {
  const user = await prisma.user.findUnique({
    where:  { id: userId, deletedAt: null },
    select: {
      id:           true,
      businessName: true,
      fullName:     true,
      county:       true,
      subCounty:    true,
      ward:         true,
      role:         true,
      mtiScore:     true,
      latitude:     true,
      longitude:    true,
      tillVerified: true,
      status:       true,
      createdAt:    true,
    },
  });

  if (!user) {
    throw new AppError('User not found.', 404, ErrorCodes.NOT_FOUND);
  }

  if (user.status !== UserStatus.ACTIVE) {
    throw new AppError('User profile is not publicly available.', 404, ErrorCodes.NOT_FOUND);
  }

  return {
    id:           user.id,
    businessName: user.businessName,
    fullName:     user.fullName,
    county:       user.county,
    subCounty:    user.subCounty,
    ward:         user.ward,
    role:         user.role,
    mtiScore:     user.mtiScore,
    latitude:     user.latitude,
    longitude:    user.longitude,
    tillVerified: user.tillVerified,
    memberSince:  user.createdAt,
  };
};

// ── Location Update ───────────────────────────────────────────

/**
 * Update a user's location from the browser Geolocation API.
 * Writes to users.latitude/longitude and triggers the PostGIS sync trigger.
 * Invalidates cached geo results for that area.
 */
export const updateLocation = async (
  userId:    string,
  latitude:  number,
  longitude: number,
): Promise<void> => {
  validateCoordinates(latitude, longitude);

  // Update PostGIS geography column via raw SQL trigger
  await updateUserGeolocation(userId, latitude, longitude);

  // Also update the plain columns via Prisma (for non-PostGIS queries)
  await prisma.user.update({
    where: { id: userId },
    data:  { latitude, longitude },
  });

  // Invalidate any cached geo results that might include this user
  // (we can't know exactly which cache keys to clear so we wipe geo entirely)
  await cacheDel(`geo:wholesaler:*`);
  await cacheDel(`geo:retailer:*`);

  logger.info({ userId, latitude, longitude }, 'User location updated');
};

// ── County Statistics ─────────────────────────────────────────

/**
 * Count of active wholesalers and retailers per county.
 * Used on the homepage / county selector.
 */
export const getCountyStats = async (): Promise<
  Array<{ county: string; wholesalers: number; retailers: number }>
> => {
  const cacheKey = 'stats:county';
  const cached   = await cacheGet<Array<{ county: string; wholesalers: number; retailers: number }>>(cacheKey);
  if (cached) return cached;

  const [wholesalerCounts, retailerCounts] = await Promise.all([
    prisma.user.groupBy({
      by:     ['county'],
      where:  { role: UserRole.WHOLESALER, status: UserStatus.ACTIVE, deletedAt: null },
      _count: { id: true },
      orderBy: { county: 'asc' },
    }),
    prisma.user.groupBy({
      by:     ['county'],
      where:  { role: UserRole.RETAILER, status: UserStatus.ACTIVE, deletedAt: null },
      _count: { id: true },
      orderBy: { county: 'asc' },
    }),
  ]);

  // Merge into a single array
  const stats = KENYA_COUNTIES.map((county) => ({
    county,
    wholesalers: wholesalerCounts.find((w) => w.county === county)?._count.id ?? 0,
    retailers:   retailerCounts.find((r) => r.county === county)?._count.id ?? 0,
  }));

  // Cache for 10 minutes (county stats change slowly)
  await cacheSet(cacheKey, stats, 600);
  return stats;
};

// ── Helpers ───────────────────────────────────────────────────

const validateCoordinates = (lat: number, lng: number): void => {
  if (lat < -90 || lat > 90) {
    throw new AppError(
      `Invalid latitude: ${lat}. Must be between -90 and 90.`,
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }
  if (lng < -180 || lng > 180) {
    throw new AppError(
      `Invalid longitude: ${lng}. Must be between -180 and 180.`,
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }

  // Kenya rough bounding box (lat: -5 to 5, lng: 34 to 42)
  const KENYA_BOUNDS = { minLat: -5, maxLat: 5, minLng: 34, maxLng: 42 };
  if (
    lat < KENYA_BOUNDS.minLat || lat > KENYA_BOUNDS.maxLat ||
    lng < KENYA_BOUNDS.minLng || lng > KENYA_BOUNDS.maxLng
  ) {
    logger.warn({ lat, lng }, 'Coordinates outside Kenya bounding box');
    // Warn but don't reject — users near borders or using VPNs shouldn't be blocked
  }
};
