/**
 * MTI – Discovery Controller
 *
 * Handles all "Find Near Me" and directory requests.
 *
 * GET  /api/discovery/wholesalers-near-me   – PostGIS ST_DWithin search
 * GET  /api/discovery/retailers-near-me     – Wholesaler's nearby retailers
 * GET  /api/discovery/wholesalers           – Paginated wholesaler directory
 * GET  /api/discovery/retailers             – Paginated retailer directory
 * GET  /api/discovery/users/:id/profile     – Public profile card
 * POST /api/discovery/location              – Update caller's location
 * GET  /api/discovery/county-stats          – Counts per county
 * GET  /api/discovery/counties              – List of all 47 Kenya counties
 */

import { Request, Response, NextFunction } from 'express';
import {
  findWholesalersNear,
  findRetailersNear,
  getWholesalerDirectory,
  getRetailerDirectory,
  getPublicProfile,
  updateLocation,
  getCountyStats,
} from '../services/discovery.service';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { AuthenticatedUser } from '../middleware/authenticate';
import { KENYA_COUNTIES } from '../../shared/src/types';

// ── GET /api/discovery/wholesalers-near-me ───────────────────

/**
 * Find wholesalers within radius of the caller's coordinates.
 * Coordinates come from the browser's HTML5 Geolocation API.
 *
 * Query params:
 *   lat      – Latitude (required)
 *   lng      – Longitude (required)
 *   radius   – Search radius in km (default 10, max 100)
 *   limit    – Max results (default 50, max 200)
 */
export const wholesalersNearMe = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const latitude  = parseFloat(String(req.query.lat));
    const longitude = parseFloat(String(req.query.lng));
    const radiusKm  = Math.min(100, parseFloat(String(req.query.radius ?? '10')));
    const limit     = Math.min(200, parseInt(String(req.query.limit ?? '50'), 10));

    if (isNaN(latitude) || isNaN(longitude)) {
      throw new AppError(
        'lat and lng query parameters are required and must be valid numbers.',
        400,
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    const result = await findWholesalersNear({ latitude, longitude, radiusKm, limit });

    res.status(200).json({
      success: true,
      data: {
        wholesalers:  result.users,
        total:        result.total,
        radiusKm:     result.radiusKm,
        queryTimeMs:  result.queryTime,
        fromCache:    result.fromCache,
        centre: { latitude, longitude },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/discovery/retailers-near-me ─────────────────────

/**
 * Find retailers within radius of the caller's coordinates.
 * Primarily used by wholesalers scouting for new clients.
 *
 * Note: Retailers' MTI scores are visible to wholesalers by design —
 * this is the core transparency feature of MTI.
 */
export const retailersNearMe = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const latitude  = parseFloat(String(req.query.lat));
    const longitude = parseFloat(String(req.query.lng));
    const radiusKm  = Math.min(100, parseFloat(String(req.query.radius ?? '10')));
    const limit     = Math.min(200, parseInt(String(req.query.limit ?? '100'), 10));

    if (isNaN(latitude) || isNaN(longitude)) {
      throw new AppError(
        'lat and lng query parameters are required and must be valid numbers.',
        400,
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    const result = await findRetailersNear({ latitude, longitude, radiusKm, limit });

    res.status(200).json({
      success: true,
      data: {
        retailers:   result.users,
        total:       result.total,
        radiusKm:    result.radiusKm,
        queryTimeMs: result.queryTime,
        fromCache:   result.fromCache,
        centre: { latitude, longitude },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/discovery/wholesalers ───────────────────────────

/**
 * Paginated directory of all active wholesalers.
 * Filterable by county, MTI score, and search term.
 *
 * Query params:
 *   county   – Kenya county name (optional)
 *   page     – Page number (default 1)
 *   limit    – Items per page (default 20, max 100)
 *   minScore – Minimum MTI score (default 0)
 *   search   – Full-text search on businessName / fullName
 */
export const wholesalerDirectory = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await getWholesalerDirectory({
      county:   req.query.county   ? String(req.query.county)   : undefined,
      page:     req.query.page     ? parseInt(String(req.query.page), 10)     : 1,
      limit:    Math.min(100, req.query.limit ? parseInt(String(req.query.limit), 10) : 20),
      minScore: req.query.minScore ? parseInt(String(req.query.minScore), 10) : 0,
      search:   req.query.search   ? String(req.query.search)   : '',
    });

    res.status(200).json({
      success: true,
      data: {
        wholesalers: result.users,
        pagination: {
          page:       result.page,
          limit:      result.limit,
          total:      result.total,
          totalPages: result.totalPages,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/discovery/retailers ─────────────────────────────

/**
 * Paginated directory of all active retailers.
 * Accessible to wholesalers and admins.
 * MTI score is always included — this is public information by MTI design.
 */
export const retailerDirectory = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await getRetailerDirectory({
      county:   req.query.county   ? String(req.query.county)   : undefined,
      page:     req.query.page     ? parseInt(String(req.query.page), 10)     : 1,
      limit:    Math.min(100, req.query.limit ? parseInt(String(req.query.limit), 10) : 20),
      minScore: req.query.minScore ? parseInt(String(req.query.minScore), 10) : 0,
      search:   req.query.search   ? String(req.query.search)   : '',
    });

    res.status(200).json({
      success: true,
      data: {
        retailers: result.users,
        pagination: {
          page:       result.page,
          limit:      result.limit,
          total:      result.total,
          totalPages: result.totalPages,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/discovery/users/:id/profile ─────────────────────

/**
 * Get a user's public directory profile.
 * Returns business info and MTI score — no email, phone, or financial data.
 */
export const publicProfile = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { id } = req.params as { id: string };
    const profile = await getPublicProfile(id);

    res.status(200).json({
      success: true,
      data: { profile },
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/discovery/location ─────────────────────────────

/**
 * Update the authenticated user's location.
 * Called by the frontend when the user grants browser geolocation.
 * Coordinates are saved to PostgreSQL and synced to PostGIS geography column.
 */
export const updateMyLocation = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user      = req.user as AuthenticatedUser;
    const { latitude, longitude } = req.body as {
      latitude:  number;
      longitude: number;
    };

    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      throw new AppError(
        'latitude and longitude must be numbers.',
        400,
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    await updateLocation(user.id, latitude, longitude);

    res.status(200).json({
      success: true,
      message: 'Location updated. You will now appear in nearby searches.',
      data: { latitude, longitude },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/discovery/county-stats ─────────────────────────

/**
 * Active wholesaler and retailer counts per county.
 * Used on the landing page and county selector.
 */
export const countyStats = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const stats = await getCountyStats();

    res.status(200).json({
      success: true,
      data: {
        counties: stats,
        totalCounties: stats.length,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/discovery/counties ──────────────────────────────

/**
 * List of all 47 Kenya counties.
 * Used to populate dropdowns in the UI — no DB query needed.
 */
export const listCounties = (
  _req: Request,
  res: Response,
): void => {
  res.status(200).json({
    success: true,
    data: {
      counties: [...KENYA_COUNTIES],
      total: KENYA_COUNTIES.length,
    },
  });
};
