/**
 * MTI – Admin Portal Routes
 *
 * All routes require: authenticate + requireRole(SUPER_ADMIN)
 * 2FA is mandatory for Super-Admin login (enforced in auth.service).
 *
 * Base path: /admin-portal
 *
 * Stats:
 *   GET  /stats                         – Platform dashboard
 *
 * User Management:
 *   GET  /users                         – Paginated user list
 *   GET  /users/search                  – Elasticsearch full-text search
 *   GET  /users/:userId                 – Full user detail
 *   POST /users/:userId/suspend         – Suspend user
 *   POST /users/:userId/reinstate       – Reinstate user
 *   POST /users/:userId/score           – Override MTI score
 *
 * Global Config:
 *   GET  /config                        – All config entries
 *   GET  /config/:key                   – Single config entry
 *   PUT  /config/:key                   – Update single config entry
 *   PUT  /config                        – Batch update config entries
 *
 * Audit Logs:
 *   GET  /audit-logs                    – Paginated audit logs
 */

import { Router } from 'express';
import { body, param, query } from 'express-validator';
import { authenticate, requireRole } from '../middleware/authenticate';
import { handleValidationErrors } from '../middleware/validate';
import { UserRole } from '@prisma/client';
import {
  getStats,
  getUsers,
  getUserById,
  suspendUserHandler,
  reinstateUserHandler,
  overrideScore,
  getConfigAll,
  getConfigByKey,
  updateConfigKey,
  updateConfigBatch,
  getAuditLogsHandler,
  searchUsers,
} from '../controllers/admin.controller';

export const adminRouter = Router();

// ── All admin routes require SUPER_ADMIN authentication ───────
adminRouter.use(authenticate);
adminRouter.use(requireRole(UserRole.SUPER_ADMIN));

// ── Platform Stats ────────────────────────────────────────────

/**
 * GET /admin-portal/stats
 * Returns platform-wide statistics (Redis-cached, 1 min TTL).
 * Updates in real-time via Socket.io whenever data changes.
 */
adminRouter.get('/stats', getStats);

// ── User Search (Elasticsearch) ───────────────────────────────

/**
 * GET /admin-portal/users/search?q=kamau&role=RETAILER&county=Nairobi
 * Full-text search across all users using Elasticsearch.
 * Supports fuzziness (handles typos).
 */
adminRouter.get(
  '/users/search',
  [
    query('q')
      .isString()
      .trim()
      .isLength({ min: 2, max: 100 })
      .withMessage('Search query must be 2–100 characters'),
    query('page').optional().isInt({ min: 1 }).withMessage('page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be 1–100'),
  ],
  handleValidationErrors,
  searchUsers,
);

// ── User Listing ──────────────────────────────────────────────

/**
 * GET /admin-portal/users?role=RETAILER&county=Nairobi&minScore=60
 */
adminRouter.get(
  '/users',
  [
    query('page').optional().isInt({ min: 1 }),
    query('limit').optional().isInt({ min: 1, max: 100 }),
    query('minScore').optional().isInt({ min: 0, max: 100 }),
    query('maxScore').optional().isInt({ min: 0, max: 100 }),
  ],
  handleValidationErrors,
  getUsers,
);

/**
 * GET /admin-portal/users/:userId
 * Full user detail including wallet, trade credit counts, score history.
 */
adminRouter.get(
  '/users/:userId',
  [param('userId').isUUID().withMessage('userId must be a valid UUID')],
  handleValidationErrors,
  getUserById,
);

/**
 * POST /admin-portal/users/:userId/suspend
 * Suspend a Retailer or Wholesaler account. Cannot suspend Super-Admins.
 */
adminRouter.post(
  '/users/:userId/suspend',
  [
    param('userId').isUUID().withMessage('userId must be a valid UUID'),
    body('reason')
      .trim()
      .isLength({ min: 10, max: 1000 })
      .withMessage('reason must be 10–1000 characters'),
  ],
  handleValidationErrors,
  suspendUserHandler,
);

/**
 * POST /admin-portal/users/:userId/reinstate
 * Reinstate a suspended account.
 */
adminRouter.post(
  '/users/:userId/reinstate',
  [
    param('userId').isUUID().withMessage('userId must be a valid UUID'),
    body('reason')
      .trim()
      .isLength({ min: 10, max: 1000 })
      .withMessage('reason must be 10–1000 characters'),
  ],
  handleValidationErrors,
  reinstateUserHandler,
);

/**
 * POST /admin-portal/users/:userId/score
 * Override a Retailer's MTI score (requires mandatory reason).
 * Emits Socket.io event to all admin dashboards in real-time.
 */
adminRouter.post(
  '/users/:userId/score',
  [
    param('userId').isUUID().withMessage('userId must be a valid UUID'),
    body('newScore')
      .isInt({ min: 0, max: 100 })
      .withMessage('newScore must be an integer between 0 and 100'),
    body('reason')
      .trim()
      .isLength({ min: 10, max: 1000 })
      .withMessage('Override reason must be at least 10 characters'),
  ],
  handleValidationErrors,
  overrideScore,
);

// ── Global Config ─────────────────────────────────────────────

/**
 * GET /admin-portal/config
 * All config entries ordered by key.
 */
adminRouter.get('/config', getConfigAll);

/**
 * GET /admin-portal/config/:key
 * Single config entry by key.
 */
adminRouter.get(
  '/config/:key',
  [param('key').matches(/^[A-Z_]{1,100}$/).withMessage('key must be uppercase letters and underscores only')],
  handleValidationErrors,
  getConfigByKey,
);

/**
 * PUT /admin-portal/config/:key
 * Update a single config entry. Broadcasts change via Socket.io.
 */
adminRouter.put(
  '/config/:key',
  [
    param('key').matches(/^[A-Z_]{1,100}$/).withMessage('key must be uppercase letters and underscores only'),
    body('value').exists().withMessage('value is required'),
  ],
  handleValidationErrors,
  updateConfigKey,
);

/**
 * PUT /admin-portal/config
 * Batch update up to 20 config entries in one request.
 */
adminRouter.put(
  '/config',
  [
    body('updates')
      .isArray({ min: 1, max: 20 })
      .withMessage('updates must be an array of 1–20 items'),
    body('updates.*.key')
      .matches(/^[A-Z_]{1,100}$/)
      .withMessage('Each update key must be uppercase letters and underscores'),
    body('updates.*.value')
      .exists()
      .withMessage('Each update must have a value'),
  ],
  handleValidationErrors,
  updateConfigBatch,
);

// ── Audit Logs ────────────────────────────────────────────────

/**
 * GET /admin-portal/audit-logs
 * Paginated, filterable audit log.
 *
 * Query params:
 *   userId – Filter by actor or target user UUID
 *   action – Filter by AuditAction enum value
 *   from   – ISO date (start of range)
 *   to     – ISO date (end of range)
 *   page   – Page number (default 1)
 *   limit  – Items per page (default 50, max 200)
 */
adminRouter.get(
  '/audit-logs',
  [
    query('page').optional().isInt({ min: 1 }),
    query('limit').optional().isInt({ min: 1, max: 200 }),
    query('from').optional().isISO8601().withMessage('from must be a valid ISO 8601 date'),
    query('to').optional().isISO8601().withMessage('to must be a valid ISO 8601 date'),
    query('userId').optional().isUUID().withMessage('userId must be a valid UUID'),
  ],
  handleValidationErrors,
  getAuditLogsHandler,
);
