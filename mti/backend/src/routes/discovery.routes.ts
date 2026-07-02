/**
 * MTI – Discovery Routes
 *
 * All under /api/discovery
 *
 * Public (no auth required – open directory):
 *   GET /wholesalers              – Paginated wholesaler listing
 *   GET /counties                 – All 47 Kenya counties
 *   GET /county-stats             – Wholesaler/retailer counts per county
 *   GET /users/:id/profile        – Public profile card
 *
 * Authenticated (any role):
 *   GET  /wholesalers-near-me     – PostGIS radius search
 *   GET  /retailers-near-me       – PostGIS radius search
 *   GET  /retailers               – Retailer directory (wholesaler + admin)
 *   POST /location                – Update own location
 */

import { Router } from 'express';
import { param, query, body } from 'express-validator';
import { authenticate, requireRole } from '../middleware/authenticate';
import { handleValidationErrors } from '../middleware/validate';
import { UserRole } from '@prisma/client';
import {
  wholesalersNearMe,
  retailersNearMe,
  wholesalerDirectory,
  retailerDirectory,
  publicProfile,
  updateMyLocation,
  countyStats,
  listCounties,
} from '../controllers/discovery.controller';

export const discoveryRouter = Router();

// ── Coordinate validation chain (reused across geo endpoints) ─
const latLngValidation = [
  query('lat')
    .exists().withMessage('lat is required')
    .isFloat({ min: -90, max: 90 }).withMessage('lat must be a valid latitude (-90 to 90)'),
  query('lng')
    .exists().withMessage('lng is required')
    .isFloat({ min: -180, max: 180 }).withMessage('lng must be a valid longitude (-180 to 180)'),
  query('radius')
    .optional()
    .isFloat({ min: 0.1, max: 100 })
    .withMessage('radius must be between 0.1 and 100 km'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 200 })
    .withMessage('limit must be between 1 and 200'),
];

const paginationValidation = [
  query('page').optional().isInt({ min: 1 }).withMessage('page must be a positive integer'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be 1–100'),
  query('minScore').optional().isInt({ min: 0, max: 100 }).withMessage('minScore must be 0–100'),
  query('search').optional().isString().isLength({ max: 100 }).trim(),
];

// ── Public Endpoints (no auth) ────────────────────────────────

/**
 * GET /api/discovery/counties
 * Full list of all 47 Kenya counties for dropdown population.
 */
discoveryRouter.get('/counties', listCounties);

/**
 * GET /api/discovery/county-stats
 * Per-county active wholesaler and retailer counts.
 */
discoveryRouter.get('/county-stats', countyStats);

/**
 * GET /api/discovery/wholesalers
 * Paginated, filterable wholesaler directory.
 * Restricted to authenticated users for directory access.
 */
discoveryRouter.get(
  '/wholesalers',
  authenticate,
  [
    ...paginationValidation,
    query('county').optional().isString().trim(),
  ],
  handleValidationErrors,
  wholesalerDirectory,
);

/**
 * GET /api/discovery/users/:id/profile
 * Public profile card for any active user.
 */
discoveryRouter.get(
  '/users/:id/profile',
  [param('id').isUUID().withMessage('id must be a valid UUID')],
  handleValidationErrors,
  publicProfile,
);

// ── Authenticated Endpoints ───────────────────────────────────

/**
 * GET /api/discovery/wholesalers-near-me
 * PostGIS ST_DWithin search — returns wholesalers sorted by distance.
 * Uses the browser HTML5 Geolocation API coordinates sent as query params.
 */
discoveryRouter.get(
  '/wholesalers-near-me',
  authenticate,
  latLngValidation,
  handleValidationErrors,
  wholesalersNearMe,
);

/**
 * GET /api/discovery/retailers-near-me
 * Wholesaler-facing: find nearby retailers.
 * Accessible by wholesalers and admins.
 */
discoveryRouter.get(
  '/retailers-near-me',
  authenticate,
  requireRole(UserRole.WHOLESALER, UserRole.SUPER_ADMIN),
  latLngValidation,
  handleValidationErrors,
  retailersNearMe,
);

/**
 * GET /api/discovery/retailers
 * Full retailer directory — wholesalers and admins only.
 * MTI scores are visible, enabling wholesalers to make informed decisions.
 */
discoveryRouter.get(
  '/retailers',
  authenticate,
  requireRole(UserRole.WHOLESALER, UserRole.SUPER_ADMIN),
  [
    ...paginationValidation,
    query('county').optional().isString().trim(),
  ],
  handleValidationErrors,
  retailerDirectory,
);

/**
 * POST /api/discovery/location
 * Save the authenticated user's current coordinates.
 * Triggers the PostGIS sync trigger automatically.
 */
discoveryRouter.post(
  '/location',
  authenticate,
  [
    body('latitude')
      .isFloat({ min: -90, max: 90 })
      .withMessage('latitude must be a valid number between -90 and 90'),
    body('longitude')
      .isFloat({ min: -180, max: 180 })
      .withMessage('longitude must be a valid number between -180 and 180'),
  ],
  handleValidationErrors,
  updateMyLocation,
);
