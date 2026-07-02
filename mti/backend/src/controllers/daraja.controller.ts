/**
 * MTI – Daraja Controller
 *
 * Outbound M-PESA operations initiated by MTI users:
 *
 *  POST /api/daraja/verify-till   – Send KES 1 ping to verify a Till
 *  POST /api/daraja/verify-pochi  – Send KES 1 ping to verify a Pochi number
 *  POST /api/daraja/pay           – Initiate STK Push for settlement
 *  GET  /api/daraja/verify-status – Check verification status
 */

import { Request, Response, NextFunction } from 'express';
import { initiateVerificationPing, initiateStkPush } from '../services/daraja.service';
import { AuthenticatedUser } from '../middleware/authenticate';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { prisma } from '../database/prisma/client';
import { writeAuditLog } from '../services/audit.service';
import { AuditAction } from '@prisma/client';
import { logger } from '../config/logger';

// ── Verify Till/Pochi ─────────────────────────────────────────

/**
 * POST /api/daraja/verify-till
 * Sends a KES 1 STK Push to verify a Lipa Na M-PESA Till number.
 * Result arrives via webhook callback.
 */
export const verifyTill = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const { tillNumber } = req.body as { tillNumber: string };

    if (!tillNumber || !/^\d{5,10}$/.test(tillNumber)) {
      throw new AppError('tillNumber must be a 5–10 digit number.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    // Check if already verified
    if ((user as any).tillVerified) {
      res.status(200).json({
        success: true,
        message: 'Your Till number is already verified.',
        data:    { verified: true },
      });
      return;
    }

    // Rate-limit: max 3 attempts per hour per user
    const recentAttempts = await prisma.tillVerification.count({
      where: {
        userId:          user.id,
        verificationType: 'TILL',
        lastAttemptAt:   { gte: new Date(Date.now() - 3_600_000) },
      },
    });

    if (recentAttempts >= 3) {
      throw new AppError(
        'Too many verification attempts. Please wait 1 hour before trying again.',
        429,
        ErrorCodes.RATE_LIMIT_EXCEEDED,
      );
    }

    // Safaricom requires Till numbers to be prefixed as a paybill shortcode
    // For Till verification we use the user's registered phone as payer
    const phoneForPing = (user as any).phoneNumber ?? (req.body.phoneNumber as string);

    const result = await initiateVerificationPing(user.id, phoneForPing, 'TILL');

    res.status(200).json({
      success: true,
      message: 'A KES 1 M-PESA prompt has been sent to your phone. Accept it to verify your Till number.',
      data: {
        checkoutRequestId: result.checkoutRequestId,
        tillNumber,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/daraja/verify-pochi
 * Sends a KES 1 STK Push to verify a Pochi La Biashara number.
 */
export const verifyPochi = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const { pochiNumber } = req.body as { pochiNumber: string };

    if (!pochiNumber || !/^\+254\d{9}$/.test(pochiNumber)) {
      throw new AppError('pochiNumber must be in +254XXXXXXXXX format.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    if ((user as any).pochiVerified) {
      res.status(200).json({
        success: true,
        message: 'Your Pochi La Biashara number is already verified.',
        data:    { verified: true },
      });
      return;
    }

    const result = await initiateVerificationPing(user.id, pochiNumber, 'POCHI');

    res.status(200).json({
      success: true,
      message: 'A KES 1 M-PESA prompt has been sent. Accept it to verify your Pochi La Biashara number.',
      data: {
        checkoutRequestId: result.checkoutRequestId,
        pochiNumber,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── Initiate Settlement Payment ───────────────────────────────

/**
 * POST /api/daraja/pay
 * Retailer initiates an STK Push to settle a trade credit.
 */
export const initiatePayment = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const { tradeCreditId } = req.body as { tradeCreditId: string };

    // Verify the trade credit belongs to this retailer and is ACTIVE
    const tradeCredit = await prisma.tradeCredit.findUnique({
      where:   { id: tradeCreditId },
      select: {
        id:              true,
        retailerId:      true,
        status:          true,
        totalDuePaisa:   true,
        principalPaisa:  true,
        interestPaisa:   true,
        wholesaler:      { select: { businessName: true } },
      },
    });

    if (!tradeCredit) {
      throw new AppError('Stock advance not found.', 404, ErrorCodes.NOT_FOUND);
    }

    if (tradeCredit.retailerId !== user.id) {
      throw new AppError('You can only settle your own stock advances.', 403, ErrorCodes.FORBIDDEN);
    }

    if (tradeCredit.status !== 'ACTIVE') {
      throw new AppError(
        `This stock advance cannot be settled in its current status: ${tradeCredit.status}`,
        400,
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    const totalDueKes = Number(tradeCredit.totalDuePaisa) / 100;

    // Use the trade credit ID as the account reference
    // so the C2B confirmation can match the payment back
    const result = await initiateStkPush(
      (user as any).phoneNumber ?? '',
      Math.ceil(totalDueKes), // Round up to whole KES (M-PESA doesn't accept decimals)
      tradeCreditId.replace(/-/g, '').substring(0, 12), // Account ref (max 12 chars)
      `MTI settlement`,
    );

    await writeAuditLog({
      actorId:      user.id,
      targetUserId: user.id,
      action:       AuditAction.DARAJA_STK_PUSH_INITIATED,
      resourceType: 'TradeCredit',
      resourceId:   tradeCreditId,
      metadata: {
        totalDueKes,
        checkoutRequestId: result.checkoutRequestId,
      },
      req,
    });

    logger.info(
      { userId: user.id, tradeCreditId, totalDueKes, checkoutRequestId: result.checkoutRequestId },
      'Settlement STK Push initiated',
    );

    res.status(200).json({
      success: true,
      message: `A payment prompt of KES ${totalDueKes.toFixed(2)} has been sent to your phone.`,
      data: {
        checkoutRequestId:   result.checkoutRequestId,
        totalDueKes,
        wholesalerName:      tradeCredit.wholesaler.businessName,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── Check Verification Status ─────────────────────────────────

/**
 * GET /api/daraja/verify-status
 * Poll the status of a pending Till/Pochi verification.
 */
export const getVerificationStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const { checkoutRequestId } = req.query as { checkoutRequestId?: string };

    let verification = null;

    if (checkoutRequestId) {
      verification = await prisma.tillVerification.findFirst({
        where: { checkoutRequestId, userId: user.id },
      });
    } else {
      // Return most recent verification for this user
      verification = await prisma.tillVerification.findFirst({
        where:   { userId: user.id },
        orderBy: { createdAt: 'desc' },
      });
    }

    if (!verification) {
      res.status(404).json({
        success: false,
        code:    'NOT_FOUND',
        message: 'No verification record found.',
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: {
        verificationType: verification.verificationType,
        verified:         verification.verified,
        verifiedAt:       verification.verifiedAt,
        attempts:         verification.attempts,
        status:           verification.verified ? 'VERIFIED' : 'PENDING',
      },
    });
  } catch (err) {
    next(err);
  }
};
