/**
 * MTI – Trade Credit Routes
 *
 * All endpoints under /api/trade-credits
 *
 * Public (no auth):
 *   GET /fee-quote  – Preview fees for a given goods value
 *
 * Retailer:
 *   POST /           – Request a new stock advance
 *   GET  /           – My active and historical credits
 *   GET  /capacity   – My MTI capacity check
 *   GET  /score      – My MTI score + history
 *   DELETE /:creditId – Cancel a PENDING credit
 *
 * Wholesaler:
 *   GET  /             – Credits awaiting my approval + history
 *   PATCH /:creditId/approve – Approve and disburse
 *   PATCH /:creditId/decline – Decline with reason
 *
 * Shared (retailer or wholesaler who owns the credit):
 *   GET /:creditId – Full credit detail with settlement breakdown
 */

import { Router } from 'express';
import { body, query, param } from 'express-validator';
import { authenticate, requireRole } from '../middleware/authenticate';
import { handleValidationErrors } from '../middleware/validate';
import { UserRole } from '@prisma/client';
import {
  requestCredit,
  approveCredit,
  declineCredit,
  cancelCredit,
  getMyCredits,
  getCreditById,
  getMyCapacity,
  getMyScore,
  getFeeQuote,
} from '../controllers/tradeCredit.controller';

export const tradeCreditRouter = Router();

// ── Public ────────────────────────────────────────────────────

/**
 * GET /api/trade-credits/fee-quote?goodsValueKes=15000&interestRatePct=5
 * Returns a fee and interest preview for a given goods value.
 * Useful for the pre-request UI screen.
 */
tradeCreditRouter.get(
  '/fee-quote',
  [
    query('goodsValueKes')
      .isFloat({ min: 100 })
      .withMessage('goodsValueKes must be at least 100'),
    query('interestRatePct')
      .optional()
      .isFloat({ min: 1, max: 15 })
      .withMessage('interestRatePct must be between 1 and 15'),
  ],
  handleValidationErrors,
  getFeeQuote,
);

// All remaining routes require authentication
tradeCreditRouter.use(authenticate);

// ── Capacity & Score (Retailer self-service) ──────────────────

/**
 * GET /api/trade-credits/capacity
 * Retailer's current MTI score, max credits allowed, active count,
 * available capacity, and whether soft-lock is active.
 */
tradeCreditRouter.get(
  '/capacity',
  requireRole(UserRole.RETAILER),
  getMyCapacity,
);

/**
 * GET /api/trade-credits/score
 * Current MTI score + paginated score history with reasons.
 */
tradeCreditRouter.get(
  '/score',
  requireRole(UserRole.RETAILER, UserRole.WHOLESALER),
  getMyScore,
);

// ── Credit Lifecycle ──────────────────────────────────────────

/**
 * POST /api/trade-credits
 * Retailer requests a new stock advance.
 */
tradeCreditRouter.post(
  '/',
  requireRole(UserRole.RETAILER),
  [
    body('wholesalerId')
      .isUUID()
      .withMessage('wholesalerId must be a valid UUID'),
    body('goodsValueKes')
      .isFloat({ min: 100, max: 5_000_000 })
      .withMessage('goodsValueKes must be between 100 and 5,000,000'),
    body('interestRatePct')
      .isFloat({ min: 1, max: 15 })
      .withMessage('interestRatePct must be between 1% and 15%'),
    body('creditPeriodDays')
      .optional()
      .isInt({ min: 1, max: 90 })
      .withMessage('creditPeriodDays must be between 1 and 90'),
    body('goodsDescription')
      .optional()
      .trim()
      .isLength({ max: 500 })
      .withMessage('goodsDescription must not exceed 500 characters'),
  ],
  handleValidationErrors,
  requestCredit,
);

/**
 * GET /api/trade-credits
 * Retailer sees their own credits. Wholesaler sees credits they issued.
 * Filter by status: ?status=ACTIVE | PENDING | SETTLED | OVERDUE
 */
tradeCreditRouter.get(
  '/',
  requireRole(UserRole.RETAILER, UserRole.WHOLESALER, UserRole.SUPER_ADMIN),
  [
    query('page').optional().isInt({ min: 1 }),
    query('limit').optional().isInt({ min: 1, max: 50 }),
    query('status')
      .optional()
      .isIn(['PENDING', 'ACTIVE', 'SETTLED', 'OVERDUE', 'DECLINED', 'CANCELLED'])
      .withMessage('Invalid status value'),
  ],
  handleValidationErrors,
  getMyCredits,
);

/**
 * GET /api/trade-credits/:creditId
 * Full detail of a single trade credit (retailer, wholesaler, or admin).
 * Includes settlement breakdown (70/30 split preview).
 */
tradeCreditRouter.get(
  '/:creditId',
  requireRole(UserRole.RETAILER, UserRole.WHOLESALER, UserRole.SUPER_ADMIN),
  [param('creditId').isUUID().withMessage('creditId must be a valid UUID')],
  handleValidationErrors,
  getCreditById,
);

/**
 * PATCH /api/trade-credits/:creditId/approve
 * Wholesaler approves and disburses the stock advance.
 * Triggers double-entry ledger entries and facilitation fee collection.
 */
tradeCreditRouter.patch(
  '/:creditId/approve',
  requireRole(UserRole.WHOLESALER, UserRole.SUPER_ADMIN),
  [param('creditId').isUUID().withMessage('creditId must be a valid UUID')],
  handleValidationErrors,
  approveCredit,
);

/**
 * PATCH /api/trade-credits/:creditId/decline
 * Wholesaler declines the request with a reason.
 */
tradeCreditRouter.patch(
  '/:creditId/decline',
  requireRole(UserRole.WHOLESALER, UserRole.SUPER_ADMIN),
  [
    param('creditId').isUUID().withMessage('creditId must be a valid UUID'),
    body('reason')
      .trim()
      .isLength({ min: 5, max: 500 })
      .withMessage('reason must be 5–500 characters'),
  ],
  handleValidationErrors,
  declineCredit,
);

/**
 * DELETE /api/trade-credits/:creditId
 * Retailer cancels their own PENDING request.
 */
tradeCreditRouter.delete(
  '/:creditId',
  requireRole(UserRole.RETAILER),
  [param('creditId').isUUID().withMessage('creditId must be a valid UUID')],
  handleValidationErrors,
  cancelCredit,
);
