/**
 * MTI – Daraja Routes
 *
 * User-initiated M-PESA actions (all require authentication).
 *
 * POST /api/daraja/verify-till   – Verify a Lipa Na M-PESA Till number
 * POST /api/daraja/verify-pochi  – Verify a Pochi La Biashara number
 * POST /api/daraja/pay           – Initiate settlement payment (STK Push)
 * GET  /api/daraja/verify-status – Poll verification status
 */

import { Router } from 'express';
import { body, query } from 'express-validator';
import { authenticate, requireRole } from '../middleware/authenticate';
import { handleValidationErrors } from '../middleware/validate';
import { UserRole } from '@prisma/client';
import {
  verifyTill,
  verifyPochi,
  initiatePayment,
  getVerificationStatus,
} from '../controllers/daraja.controller';

export const darajaRouter = Router();

// All Daraja routes require authentication
darajaRouter.use(authenticate);

/**
 * POST /api/daraja/verify-till
 * Wholesaler verifies their Lipa Na M-PESA Till number with a KES 1 ping.
 */
darajaRouter.post(
  '/verify-till',
  requireRole(UserRole.WHOLESALER, UserRole.SUPER_ADMIN),
  [
    body('tillNumber')
      .matches(/^\d{5,10}$/)
      .withMessage('tillNumber must be 5–10 digits'),
  ],
  handleValidationErrors,
  verifyTill,
);

/**
 * POST /api/daraja/verify-pochi
 * Retailer verifies their Pochi La Biashara number with a KES 1 ping.
 */
darajaRouter.post(
  '/verify-pochi',
  requireRole(UserRole.RETAILER, UserRole.WHOLESALER, UserRole.SUPER_ADMIN),
  [
    body('pochiNumber')
      .matches(/^\+254\d{9}$/)
      .withMessage('pochiNumber must be in +254XXXXXXXXX format'),
  ],
  handleValidationErrors,
  verifyPochi,
);

/**
 * POST /api/daraja/pay
 * Retailer initiates a settlement payment for an active stock advance.
 */
darajaRouter.post(
  '/pay',
  requireRole(UserRole.RETAILER),
  [
    body('tradeCreditId')
      .isUUID()
      .withMessage('tradeCreditId must be a valid UUID'),
  ],
  handleValidationErrors,
  initiatePayment,
);

/**
 * GET /api/daraja/verify-status
 * Poll the status of a pending verification ping.
 */
darajaRouter.get(
  '/verify-status',
  [
    query('checkoutRequestId')
      .optional()
      .isString()
      .withMessage('checkoutRequestId must be a string'),
  ],
  handleValidationErrors,
  getVerificationStatus,
);
