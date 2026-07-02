/**
 * MTI – Wallet Routes
 *
 * All endpoints are under /api/wallets
 *
 * User routes (authenticated):
 *   GET  /balance         – Own wallet balance (Redis-cached)
 *   GET  /ledger          – Own paginated ledger (filterable)
 *   GET  /statement       – Own 30-day statement with summary
 *
 * Admin routes (SUPER_ADMIN only):
 *   GET  /:userId/balance  – Any user's balance
 *   GET  /:userId/ledger   – Any user's ledger
 *   GET  /:userId/reconcile – Verify double-entry integrity
 *   POST /transfer          – Internal wallet transfer
 *   POST /lock              – Lock user funds
 *   POST /unlock            – Unlock user funds
 */

import { Router } from 'express';
import { body, query, param } from 'express-validator';
import { authenticate, requireRole } from '../middleware/authenticate';
import { handleValidationErrors } from '../middleware/validate';
import { UserRole } from '@prisma/client';
import {
  getMyBalance,
  getUserBalance,
  transfer,
  getMyLedger,
  getUserLedger,
  getMyStatement,
  lockUserFunds,
  unlockUserFunds,
  reconcileWallet,
} from '../controllers/wallet.controller';

export const walletRouter = Router();

// All wallet routes require authentication
walletRouter.use(authenticate);

// ── User Routes ───────────────────────────────────────────────

/**
 * GET /api/wallets/balance
 * Current user's wallet balance (Redis-cached, 60 s TTL).
 */
walletRouter.get('/balance', getMyBalance);

/**
 * GET /api/wallets/ledger
 * Current user's paginated ledger history.
 *
 * Query params:
 *   page     – Page number (default 1)
 *   limit    – Items per page (default 20, max 100)
 *   category – Filter by LedgerCategory enum value
 *   from     – ISO date string (start of range)
 *   to       – ISO date string (end of range)
 */
walletRouter.get(
  '/ledger',
  [
    query('page').optional().isInt({ min: 1 }).withMessage('page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be 1–100'),
    query('from').optional().isISO8601().withMessage('from must be a valid ISO 8601 date'),
    query('to').optional().isISO8601().withMessage('to must be a valid ISO 8601 date'),
  ],
  handleValidationErrors,
  getMyLedger,
);

/**
 * GET /api/wallets/statement
 * 30-day statement with credit/debit summary totals.
 */
walletRouter.get('/statement', getMyStatement);

// ── Admin Routes (SUPER_ADMIN only) ───────────────────────────

/**
 * POST /api/wallets/transfer
 * Internal transfer between two user wallets.
 * Creates 2 ledger entries (DEBIT on source, CREDIT on destination).
 */
walletRouter.post(
  '/transfer',
  requireRole(UserRole.SUPER_ADMIN),
  [
    body('fromUserId')
      .isUUID()
      .withMessage('fromUserId must be a valid UUID'),
    body('toUserId')
      .isUUID()
      .withMessage('toUserId must be a valid UUID'),
    body('amountKes')
      .isFloat({ min: 1 })
      .withMessage('amountKes must be a positive number (minimum KES 1)'),
    body('description')
      .trim()
      .isLength({ min: 5, max: 500 })
      .withMessage('description must be 5–500 characters'),
  ],
  handleValidationErrors,
  transfer,
);

/**
 * POST /api/wallets/lock
 * Lock a portion of a user's wallet balance.
 */
walletRouter.post(
  '/lock',
  requireRole(UserRole.SUPER_ADMIN),
  [
    body('userId').isUUID().withMessage('userId must be a valid UUID'),
    body('amountKes').isFloat({ min: 1 }).withMessage('amountKes must be positive'),
    body('reason').trim().isLength({ min: 5, max: 255 }).withMessage('reason is required'),
  ],
  handleValidationErrors,
  lockUserFunds,
);

/**
 * POST /api/wallets/unlock
 * Release locked funds.
 */
walletRouter.post(
  '/unlock',
  requireRole(UserRole.SUPER_ADMIN),
  [
    body('userId').isUUID().withMessage('userId must be a valid UUID'),
    body('amountKes').isFloat({ min: 1 }).withMessage('amountKes must be positive'),
    body('reason').trim().isLength({ min: 5, max: 255 }).withMessage('reason is required'),
  ],
  handleValidationErrors,
  unlockUserFunds,
);

/**
 * GET /api/wallets/:userId/balance
 * Admin view of any user's balance.
 */
walletRouter.get(
  '/:userId/balance',
  requireRole(UserRole.SUPER_ADMIN),
  [param('userId').isUUID().withMessage('userId must be a valid UUID')],
  handleValidationErrors,
  getUserBalance,
);

/**
 * GET /api/wallets/:userId/ledger
 * Admin view of any user's ledger.
 */
walletRouter.get(
  '/:userId/ledger',
  requireRole(UserRole.SUPER_ADMIN),
  [param('userId').isUUID().withMessage('userId must be a valid UUID')],
  handleValidationErrors,
  getUserLedger,
);

/**
 * GET /api/wallets/:userId/reconcile
 * Verify wallet balance matches the sum of double-entry ledger entries.
 * Used for reconciliation audits and automated health checks.
 */
walletRouter.get(
  '/:userId/reconcile',
  requireRole(UserRole.SUPER_ADMIN),
  [param('userId').isUUID().withMessage('userId must be a valid UUID')],
  handleValidationErrors,
  reconcileWallet,
);
