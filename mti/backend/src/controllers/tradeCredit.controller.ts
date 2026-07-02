/**
 * MTI – Trade Credit Controller
 *
 * HTTP layer for the trade credit engine.
 * All business logic lives in tradeCredit.service.ts and score.service.ts.
 */

import { Request, Response, NextFunction } from 'express';
import {
  requestTradeCredit,
  approveTradeCredit,
  declineTradeCredit,
  cancelTradeCredit,
  getRetailerTradeCredits,
  getWholesalerTradeCredits,
  getTradeCreditById,
  calculateFacilitationFee,
  calculateInterest,
  computeSettlementBreakdown,
} from '../services/tradeCredit.service';
import {
  checkTradeCreditCapacity,
  getMtiScore,
  getScoreHistory,
} from '../services/score.service';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { AuthenticatedUser } from '../middleware/authenticate';
import { kesToPaisa, paisaToKes, formatKes } from '../database/dbUtils';
import { TradeCreditStatus } from '@prisma/client';

// ── Request a Trade Credit (Retailer) ─────────────────────────

export const requestCredit = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;

    if (user.role !== 'RETAILER') {
      throw new AppError(
        'Only retailers can request a stock advance.',
        403,
        ErrorCodes.FORBIDDEN,
      );
    }

    const {
      wholesalerId,
      goodsValueKes,
      interestRatePct,
      creditPeriodDays,
      goodsDescription,
    } = req.body as {
      wholesalerId:     string;
      goodsValueKes:    number;
      interestRatePct:  number;
      creditPeriodDays?: number;
      goodsDescription?: string;
    };

    const tradeCredit = await requestTradeCredit(
      {
        retailerId:      user.id,
        wholesalerId,
        goodsValueKes,
        interestRatePct,
        creditPeriodDays: creditPeriodDays ?? 30,
        goodsDescription,
      },
      req,
    );

    res.status(201).json({
      success: true,
      message: 'Stock advance request submitted. Awaiting wholesaler approval.',
      data:    { tradeCredit },
    });
  } catch (err) {
    next(err);
  }
};

// ── Approve a Trade Credit (Wholesaler) ───────────────────────

export const approveCredit = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user           = req.user as AuthenticatedUser;
    const { creditId }   = req.params as { creditId: string };

    if (user.role !== 'WHOLESALER' && user.role !== 'SUPER_ADMIN') {
      throw new AppError('Only wholesalers can approve trade credits.', 403, ErrorCodes.FORBIDDEN);
    }

    const tradeCredit = await approveTradeCredit(
      { tradeCreditId: creditId, wholesalerId: user.id },
      req,
    );

    res.status(200).json({
      success: true,
      message: 'Trade credit approved. Stock advance has been disbursed.',
      data:    { tradeCredit },
    });
  } catch (err) {
    next(err);
  }
};

// ── Decline a Trade Credit (Wholesaler) ───────────────────────

export const declineCredit = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user         = req.user as AuthenticatedUser;
    const { creditId } = req.params as { creditId: string };
    const { reason }   = req.body as { reason: string };

    if (user.role !== 'WHOLESALER' && user.role !== 'SUPER_ADMIN') {
      throw new AppError('Only wholesalers can decline trade credits.', 403, ErrorCodes.FORBIDDEN);
    }

    await declineTradeCredit(creditId, user.id, reason, req);

    res.status(200).json({
      success: true,
      message: 'Trade credit request declined.',
    });
  } catch (err) {
    next(err);
  }
};

// ── Cancel a Trade Credit (Retailer) ─────────────────────────

export const cancelCredit = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user         = req.user as AuthenticatedUser;
    const { creditId } = req.params as { creditId: string };

    await cancelTradeCredit(creditId, user.id, req);

    res.status(200).json({
      success: true,
      message: 'Trade credit request cancelled.',
    });
  } catch (err) {
    next(err);
  }
};

// ── Get My Trade Credits (Retailer or Wholesaler) ─────────────

export const getMyCredits = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user   = req.user as AuthenticatedUser;
    const page   = Math.max(1, parseInt(String(req.query.page  ?? '1'),  10));
    const limit  = Math.min(50,  parseInt(String(req.query.limit ?? '20'), 10));
    const status = req.query.status as TradeCreditStatus | undefined;

    let result;

    if (user.role === 'RETAILER') {
      result = await getRetailerTradeCredits(user.id, status, page, limit);
    } else if (user.role === 'WHOLESALER') {
      result = await getWholesalerTradeCredits(user.id, status, page, limit);
    } else {
      // Admin can see all – handled by admin route
      throw new AppError('Use the admin route to list all credits.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    res.status(200).json({
      success: true,
      data: {
        credits:    result.credits,
        pagination: {
          page,
          limit,
          total:      result.total,
          totalPages: result.totalPages,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── Get Single Trade Credit ───────────────────────────────────

export const getCreditById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user         = req.user as AuthenticatedUser;
    const { creditId } = req.params as { creditId: string };

    const tradeCredit = await getTradeCreditById(creditId, user.id, user.role);

    res.status(200).json({
      success: true,
      data: { tradeCredit },
    });
  } catch (err) {
    next(err);
  }
};

// ── Capacity Check (Retailer self-service) ────────────────────

export const getMyCapacity = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;

    if (user.role !== 'RETAILER') {
      throw new AppError('Capacity check is only applicable to retailers.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    const capacity = await checkTradeCreditCapacity(user.id);

    res.status(200).json({
      success: true,
      data: { capacity },
    });
  } catch (err) {
    next(err);
  }
};

// ── MTI Score ─────────────────────────────────────────────────

export const getMyScore = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user  = req.user as AuthenticatedUser;
    const score = await getMtiScore(user.id);
    const page  = Math.max(1, parseInt(String(req.query.page ?? '1'), 10));

    const history = await getScoreHistory(user.id, page, 10);

    res.status(200).json({
      success: true,
      data: {
        mtiScore:   score,
        history:    history.entries,
        pagination: {
          page,
          total:      history.total,
          totalPages: history.totalPages,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── Fee Quote (preview before requesting) ────────────────────

export const getFeeQuote = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const goodsValueKes   = parseFloat(String(req.query.goodsValueKes));
    const interestRatePct = parseFloat(String(req.query.interestRatePct ?? '5'));

    if (isNaN(goodsValueKes) || goodsValueKes <= 0) {
      throw new AppError('goodsValueKes must be a positive number.', 400, ErrorCodes.VALIDATION_ERROR);
    }
    if (interestRatePct < 1 || interestRatePct > 15) {
      throw new AppError('interestRatePct must be between 1 and 15.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    const principalPaisa = kesToPaisa(goodsValueKes);
    const { feePaisa, feeKes, tierName } = calculateFacilitationFee(goodsValueKes);
    const interestPaisa  = calculateInterest(principalPaisa, interestRatePct);
    const breakdown      = computeSettlementBreakdown(principalPaisa, interestPaisa, feePaisa);

    res.status(200).json({
      success: true,
      data: {
        quote: {
          goodsValueKes,
          interestRatePct,
          facilitationFee:     { kes: feeKes, tier: tierName, formatted: formatKes(feePaisa) },
          interest:            { kes: paisaToKes(interestPaisa), formatted: formatKes(interestPaisa) },
          totalDue:            { kes: goodsValueKes + paisaToKes(interestPaisa), formatted: formatKes(principalPaisa + interestPaisa) },
          totalWithFee:        { kes: goodsValueKes + paisaToKes(interestPaisa) + feeKes },
          settlementBreakdown: breakdown,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};
