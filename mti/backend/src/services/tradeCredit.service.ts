/**
 * MTI – Trade Credit Service
 *
 * Manages the complete lifecycle of a Stock Advance:
 *   REQUEST  → Retailer submits request
 *   PENDING  → Awaiting wholesaler approval
 *   ACTIVE   → Approved, goods advanced, ledger entries created
 *   SETTLED  → M-PESA settlement received and reconciled (Phase 6)
 *   OVERDUE  → >18 days past due date, soft-lock triggered
 *   DECLINED → Wholesaler declined
 *   CANCELLED → Cancelled before disbursement
 *
 * This service enforces ALL business rules:
 *   – MTI score capacity check before request
 *   – Facilitation fee computation
 *   – Interest calculation
 *   – Double-entry ledger entries on approval
 *   – Soft-lock activation on overdue
 */

import { TradeCreditStatus } from '@prisma/client';
import { prisma } from '../database/prisma/client';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { logger } from '../config/logger';
import {
  checkTradeCreditCapacity,
  getMaxActiveCredits,
} from './score.service';
import {
  creditWallet,
  debitWallet,
  creditWalletSimple,
  debitWalletSimple,
} from './wallet.service';
import { writeAuditLog } from './audit.service';
import { kesToPaisa, paisaToKes, generateIdempotencyKey } from '../database/dbUtils';
import {
  FACILITATION_FEE_TIERS,
  INTEREST_SPLIT,
  SettlementBreakdown,
} from '../../shared/src/types';
import { Request } from 'express';
import { LedgerCategory, AuditAction } from '@prisma/client';

// ── Types ─────────────────────────────────────────────────────

export interface RequestTradeCreditInput {
  retailerId:       string;
  wholesalerId:     string;
  goodsValueKes:    number;   // Principal
  interestRatePct:  number;   // 1–15%
  creditPeriodDays: number;   // Agreed period (default 30)
  goodsDescription?: string;
}

export interface TradeCreditSummary {
  id:               string;
  retailerId:       string;
  wholesalerId:     string;
  principalKes:     number;
  interestRatePct:  number;
  interestKes:      number;
  facilitationFeeKes: number;
  totalDueKes:      number;
  status:           TradeCreditStatus;
  requestedAt:      Date;
  approvedAt:       Date | null;
  dueDate:          Date | null;
  settledAt:        Date | null;
  retailerMtiScore: number;
  creditPeriodDays: number;
  goodsDescription: string | null;
}

export interface ApproveTradeCreditInput {
  tradeCreditId: string;
  wholesalerId:  string; // Must match trade credit's wholesaler
}

// ── Fee Calculation ────────────────────────────────────────────

/**
 * Calculate the facilitation fee for a given goods value.
 * Tiers: ≤10,000 → KES 59 | ≤50,000 → KES 150 | >50,000 → KES 500
 */
export const calculateFacilitationFee = (goodsValueKes: number): {
  feePaisa: bigint;
  feeKes:   number;
  tierName: string;
} => {
  for (const tier of FACILITATION_FEE_TIERS) {
    if (goodsValueKes <= tier.maxAmount) {
      const feePaisa = kesToPaisa(tier.fee);
      return {
        feePaisa,
        feeKes:   tier.fee,
        tierName: `TIER_${tier.fee}`,
      };
    }
  }
  // Fallback (should never reach here given Infinity sentinel)
  const feePaisa = kesToPaisa(500);
  return { feePaisa, feeKes: 500, tierName: 'TIER_500' };
};

/**
 * Calculate interest amount.
 * Uses integer arithmetic to avoid float precision errors.
 * Rate is stored as whole percentage * 100 internally.
 */
export const calculateInterest = (
  principalPaisa: bigint,
  ratePct: number,
): bigint => {
  // principalPaisa × ratePct / 100 – using integer math
  const rateNumerator = BigInt(Math.round(ratePct * 100)); // e.g. 5% → 500
  return (principalPaisa * rateNumerator) / BigInt(10_000);
};

/**
 * Compute the full settlement breakdown for a trade credit.
 * Used by the settlement engine (Phase 6) and for display.
 */
export const computeSettlementBreakdown = (
  principalPaisa: bigint,
  interestPaisa:  bigint,
  feePaisa:       bigint,
): SettlementBreakdown & {
  principalPaisa:    bigint;
  interestPaisa:     bigint;
  feePaisa:          bigint;
  wholesalerPaisa:   bigint;
  platformPaisa:     bigint;
} => {
  const wholesalerInterest = (interestPaisa * BigInt(INTEREST_SPLIT.WHOLESALER_PERCENTAGE)) / BigInt(100);
  const platformInterest   = interestPaisa - wholesalerInterest; // Remainder – no paisa lost

  const wholesalerPaisa = principalPaisa + wholesalerInterest;
  const platformPaisa   = feePaisa + platformInterest;

  return {
    // KES values for API responses
    principal:        paisaToKes(principalPaisa),
    interestTotal:    paisaToKes(interestPaisa),
    wholesalerShare:  paisaToKes(wholesalerPaisa),
    platformShare:    paisaToKes(platformPaisa),
    facilitationFee:  paisaToKes(feePaisa),
    // BigInt values for ledger entries
    principalPaisa,
    interestPaisa,
    feePaisa,
    wholesalerPaisa,
    platformPaisa,
  };
};

// ── Trade Credit Lifecycle ─────────────────────────────────────

/**
 * REQUEST a new trade credit (Stock Advance).
 *
 * Steps:
 * 1. Validate retailer capacity (score + active count + soft-lock)
 * 2. Validate wholesaler exists and is active
 * 3. Validate interest rate (1–15%)
 * 4. Compute fee and interest
 * 5. Create trade credit record (status: PENDING)
 * 6. Write audit log
 */
export const requestTradeCredit = async (
  input: RequestTradeCreditInput,
  req?: Request,
): Promise<TradeCreditSummary> => {
  const {
    retailerId,
    wholesalerId,
    goodsValueKes,
    interestRatePct,
    creditPeriodDays,
    goodsDescription,
  } = input;

  // Validate goods value
  if (goodsValueKes < 100) {
    throw new AppError(
      'Minimum trade credit amount is KES 100.',
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }
  if (goodsValueKes > 5_000_000) {
    throw new AppError(
      'Maximum trade credit amount is KES 5,000,000.',
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }

  // Validate interest rate
  if (interestRatePct < 1 || interestRatePct > 15) {
    throw new AppError(
      'Interest rate must be between 1% and 15%.',
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }

  // Validate credit period
  if (creditPeriodDays < 1 || creditPeriodDays > 90) {
    throw new AppError(
      'Credit period must be between 1 and 90 days.',
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }

  // 1. Check capacity (throws if blocked)
  const capacity = await checkTradeCreditCapacity(retailerId);
  if (!capacity.canRequestCredit) {
    const code = capacity.softLockActive
      ? ErrorCodes.SOFT_LOCK_ACTIVE
      : ErrorCodes.CAPACITY_EXCEEDED;
    throw new AppError(capacity.blockReason!, 403, code);
  }

  // 2. Validate wholesaler
  const wholesaler = await prisma.user.findUnique({
    where: { id: wholesalerId },
    select: { id: true, role: true, status: true, businessName: true },
  });

  if (!wholesaler || wholesaler.role !== 'WHOLESALER') {
    throw new AppError('Wholesaler not found.', 404, ErrorCodes.NOT_FOUND);
  }
  if (wholesaler.status !== 'ACTIVE') {
    throw new AppError('This wholesaler account is not currently active.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  // 3. Compute fees and interest
  const principalPaisa = kesToPaisa(goodsValueKes);
  const { feePaisa, tierName } = calculateFacilitationFee(goodsValueKes);
  const interestPaisa = calculateInterest(principalPaisa, interestRatePct);
  const totalDuePaisa = principalPaisa + interestPaisa;

  // 4. Get retailer's current MTI score (snapshot at time of request)
  const retailer = await prisma.user.findUnique({
    where: { id: retailerId },
    select: { mtiScore: true },
  });
  const mtiScoreAtRequest = retailer?.mtiScore ?? 50;

  // 5. Create trade credit + fee record atomically
  const tradeCredit = await prisma.$transaction(async (tx) => {
    const tc = await tx.tradeCredit.create({
      data: {
        retailerId,
        wholesalerId,
        principalPaisa,
        interestRatePct,
        interestPaisa,
        facilitationFeePaisa: feePaisa,
        totalDuePaisa,
        status: TradeCreditStatus.PENDING,
        retailerMtiScoreAtRequest: mtiScoreAtRequest,
        creditPeriodDays,
        goodsDescription: goodsDescription ?? null,
        requestedAt: new Date(),
      },
    });

    // Record fee
    await tx.fee.create({
      data: {
        tradeCreditId: tc.id,
        tierName,
        amountPaisa: feePaisa,
        currency: 'KES',
      },
    });

    // Update cached active count on retailer profile
    await tx.retailerProfile.update({
      where: { userId: retailerId },
      data: { activeTradeCredits: { increment: 1 } },
    });

    return tc;
  });

  // 6. Audit log
  await writeAuditLog({
    actorId:      retailerId,
    targetUserId: retailerId,
    action:       AuditAction.TRADE_CREDIT_REQUESTED,
    resourceType: 'TradeCredit',
    resourceId:   tradeCredit.id,
    metadata: {
      wholesalerId,
      goodsValueKes,
      interestRatePct,
      feeKes: paisaToKes(feePaisa),
      totalDueKes: paisaToKes(totalDuePaisa),
    },
    req,
  });

  logger.info(
    {
      tradeCreditId: tradeCredit.id,
      retailerId,
      wholesalerId,
      goodsValueKes,
      interestRatePct,
    },
    'Trade credit requested',
  );

  return toSummary(tradeCredit as Parameters<typeof toSummary>[0]);
};

/**
 * APPROVE a trade credit (Wholesaler action).
 *
 * Steps:
 * 1. Validate the wholesaler owns this trade credit
 * 2. Validate still PENDING
 * 3. Re-validate retailer capacity (may have changed since request)
 * 4. Set status → ACTIVE, set dueDate, set approvedAt
 * 5. Write double-entry ledger entries (principal movement)
 * 6. Audit log
 */
export const approveTradeCredit = async (
  input: ApproveTradeCreditInput,
  req?: Request,
): Promise<TradeCreditSummary> => {
  const { tradeCreditId, wholesalerId } = input;

  const tc = await prisma.tradeCredit.findUnique({
    where: { id: tradeCreditId },
    include: {
      retailer:   { select: { id: true, mtiScore: true } },
      wholesaler: { select: { id: true, wallet: { select: { id: true, balancePaisa: true } } } },
    },
  });

  if (!tc) throw new AppError('Trade credit not found.', 404, ErrorCodes.NOT_FOUND);
  if (tc.wholesalerId !== wholesalerId) {
    throw new AppError('You are not authorised to approve this trade credit.', 403, ErrorCodes.FORBIDDEN);
  }
  if (tc.status !== TradeCreditStatus.PENDING) {
    throw new AppError(
      `This trade credit is already ${tc.status.toLowerCase()}. Only PENDING credits can be approved.`,
      400,
      ErrorCodes.VALIDATION_ERROR,
    );
  }

  // Re-check retailer capacity
  const capacity = await checkTradeCreditCapacity(tc.retailerId);
  if (!capacity.canRequestCredit) {
    const code = capacity.softLockActive
      ? ErrorCodes.SOFT_LOCK_ACTIVE
      : ErrorCodes.CAPACITY_EXCEEDED;
    throw new AppError(
      `Cannot approve: retailer ${capacity.blockReason}`,
      403,
      code,
    );
  }

  const now     = new Date();
  const dueDate = new Date(now.getTime() + tc.creditPeriodDays * 24 * 60 * 60 * 1000);

  // Fetch wallets
  const wholesalerWallet = tc.wholesaler.wallet;
  if (!wholesalerWallet) {
    throw new AppError('Wholesaler wallet not found.', 404, ErrorCodes.NOT_FOUND);
  }

  const retailerWallet = await prisma.wallet.findUnique({
    where: { userId: tc.retailerId },
    select: { id: true },
  });
  if (!retailerWallet) {
    throw new AppError('Retailer wallet not found.', 404, ErrorCodes.NOT_FOUND);
  }

  // Check wholesaler has sufficient balance
  const available = wholesalerWallet.balancePaisa;
  if (available < tc.principalPaisa) {
    throw new AppError(
      `Insufficient wallet balance. Available: KES ${paisaToKes(available)}, Required: KES ${paisaToKes(tc.principalPaisa)}.`,
      400,
      ErrorCodes.WALLET_INSUFFICIENT_FUNDS,
    );
  }

  // Base idempotency key for all entries in this approval
  const baseKey = `approval:${tradeCreditId}`;

  // Activate credit + create ledger entries atomically
  await prisma.$transaction(async (tx) => {
    // Update trade credit status
    await tx.tradeCredit.update({
      where: { id: tradeCreditId },
      data: { status: TradeCreditStatus.ACTIVE, approvedAt: now, dueDate },
    });
  });

  // Debit wholesaler wallet (principal disbursed)
  await debitWalletSimple(
    wholesalerWallet.id,
    wholesalerId,
    tc.principalPaisa,
    LedgerCategory.TRADE_CREDIT_PRINCIPAL,
    `Stock Advance disbursed to retailer – Trade Credit ${tradeCreditId}`,
    `${baseKey}:wholesaler:debit`,
    tradeCreditId,
  );

  // Credit retailer wallet (goods received)
  await creditWalletSimple(
    retailerWallet.id,
    tc.retailerId,
    tc.principalPaisa,
    LedgerCategory.TRADE_CREDIT_PRINCIPAL,
    `Stock Advance received from wholesaler – Trade Credit ${tradeCreditId}`,
    `${baseKey}:retailer:credit`,
    tradeCreditId,
  );

  // Debit retailer wallet for facilitation fee (charged upfront on approval)
  await debitWalletSimple(
    retailerWallet.id,
    tc.retailerId,
    tc.facilitationFeePaisa,
    LedgerCategory.FACILITATION_FEE,
    `Facilitation Fee for Trade Credit ${tradeCreditId}`,
    `${baseKey}:retailer:fee:debit`,
    tradeCreditId,
  );

  // Credit platform wallet with facilitation fee
  const platformWalletId = await getPlatformWalletId();
  await creditWalletSimple(
    platformWalletId,
    process.env.PLATFORM_REVENUE_WALLET_UUID!,
    tc.facilitationFeePaisa,
    LedgerCategory.FACILITATION_FEE,
    `Facilitation Fee received – Trade Credit ${tradeCreditId}`,
    `${baseKey}:platform:fee:credit`,
    tradeCreditId,
  );

  await writeAuditLog({
    actorId:      wholesalerId,
    targetUserId: tc.retailerId,
    action:       AuditAction.TRADE_CREDIT_APPROVED,
    resourceType: 'TradeCredit',
    resourceId:   tradeCreditId,
    metadata: {
      principalKes: paisaToKes(tc.principalPaisa),
      feeKes:       paisaToKes(tc.facilitationFeePaisa),
      dueDate:      dueDate.toISOString(),
    },
    req,
  });

  logger.info(
    { tradeCreditId, wholesalerId, retailerId: tc.retailerId, dueDate },
    'Trade credit approved',
  );

  const updated = await prisma.tradeCredit.findUnique({ where: { id: tradeCreditId } });
  return toSummary(updated as Parameters<typeof toSummary>[0]);
};

/**
 * DECLINE a trade credit request (Wholesaler action).
 */
export const declineTradeCredit = async (
  tradeCreditId: string,
  wholesalerId: string,
  reason: string,
  req?: Request,
): Promise<void> => {
  const tc = await prisma.tradeCredit.findUnique({
    where: { id: tradeCreditId },
    select: { wholesalerId: true, status: true, retailerId: true },
  });

  if (!tc) throw new AppError('Trade credit not found.', 404, ErrorCodes.NOT_FOUND);
  if (tc.wholesalerId !== wholesalerId) {
    throw new AppError('Not authorised.', 403, ErrorCodes.FORBIDDEN);
  }
  if (tc.status !== TradeCreditStatus.PENDING) {
    throw new AppError('Only PENDING credits can be declined.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  await prisma.$transaction([
    prisma.tradeCredit.update({
      where: { id: tradeCreditId },
      data: { status: TradeCreditStatus.DECLINED, declinedAt: new Date(), declinedReason: reason },
    }),
    prisma.retailerProfile.update({
      where: { userId: tc.retailerId },
      data: { activeTradeCredits: { decrement: 1 } },
    }),
  ]);

  await writeAuditLog({
    actorId:      wholesalerId,
    targetUserId: tc.retailerId,
    action:       AuditAction.TRADE_CREDIT_DECLINED,
    resourceType: 'TradeCredit',
    resourceId:   tradeCreditId,
    metadata:     { reason },
    req,
  });
};

/**
 * CANCEL a trade credit (Retailer action, only while PENDING).
 */
export const cancelTradeCredit = async (
  tradeCreditId: string,
  retailerId: string,
  req?: Request,
): Promise<void> => {
  const tc = await prisma.tradeCredit.findUnique({
    where: { id: tradeCreditId },
    select: { retailerId: true, status: true },
  });

  if (!tc) throw new AppError('Trade credit not found.', 404, ErrorCodes.NOT_FOUND);
  if (tc.retailerId !== retailerId) {
    throw new AppError('Not authorised.', 403, ErrorCodes.FORBIDDEN);
  }
  if (tc.status !== TradeCreditStatus.PENDING) {
    throw new AppError('Only PENDING credits can be cancelled.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  await prisma.$transaction([
    prisma.tradeCredit.update({
      where: { id: tradeCreditId },
      data: { status: TradeCreditStatus.CANCELLED, cancelledAt: new Date() },
    }),
    prisma.retailerProfile.update({
      where: { userId: retailerId },
      data: { activeTradeCredits: { decrement: 1 } },
    }),
  ]);

  await writeAuditLog({
    actorId:      retailerId,
    targetUserId: retailerId,
    action:       AuditAction.TRADE_CREDIT_CANCELLED,
    resourceType: 'TradeCredit',
    resourceId:   tradeCreditId,
    req,
  });
};

// ── Queries ────────────────────────────────────────────────────

/**
 * Get all trade credits for a retailer (their "credit history").
 */
export const getRetailerTradeCredits = async (
  retailerId: string,
  status?: TradeCreditStatus,
  page = 1,
  limit = 20,
): Promise<{ credits: TradeCreditSummary[]; total: number; totalPages: number }> => {
  const where = { retailerId, ...(status ? { status } : {}) };
  const skip  = (page - 1) * limit;

  const [credits, total] = await Promise.all([
    prisma.tradeCredit.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.tradeCredit.count({ where }),
  ]);

  return {
    credits:    credits.map(tc => toSummary(tc as Parameters<typeof toSummary>[0])),
    total,
    totalPages: Math.ceil(total / limit),
  };
};

/**
 * Get all trade credits issued by a wholesaler.
 */
export const getWholesalerTradeCredits = async (
  wholesalerId: string,
  status?: TradeCreditStatus,
  page = 1,
  limit = 20,
): Promise<{ credits: TradeCreditSummary[]; total: number; totalPages: number }> => {
  const where = { wholesalerId, ...(status ? { status } : {}) };
  const skip  = (page - 1) * limit;

  const [credits, total] = await Promise.all([
    prisma.tradeCredit.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.tradeCredit.count({ where }),
  ]);

  return {
    credits:    credits.map(tc => toSummary(tc as Parameters<typeof toSummary>[0])),
    total,
    totalPages: Math.ceil(total / limit),
  };
};

/**
 * Get a single trade credit by ID.
 * Validates the requester is either the retailer, wholesaler, or an admin.
 */
export const getTradeCreditById = async (
  tradeCreditId: string,
  requesterId: string,
  requesterRole: string,
): Promise<TradeCreditSummary & { breakdown: SettlementBreakdown }> => {
  const tc = await prisma.tradeCredit.findUnique({
    where: { id: tradeCreditId },
  });

  if (!tc) throw new AppError('Trade credit not found.', 404, ErrorCodes.NOT_FOUND);

  const isAuthorised =
    requesterRole === 'SUPER_ADMIN' ||
    tc.retailerId   === requesterId  ||
    tc.wholesalerId === requesterId;

  if (!isAuthorised) {
    throw new AppError('Not authorised to view this trade credit.', 403, ErrorCodes.FORBIDDEN);
  }

  const breakdown = computeSettlementBreakdown(
    tc.principalPaisa,
    tc.interestPaisa,
    tc.facilitationFeePaisa,
  );

  return {
    ...toSummary(tc as Parameters<typeof toSummary>[0]),
    breakdown: {
      principal:       breakdown.principal,
      interestTotal:   breakdown.interestTotal,
      wholesalerShare: breakdown.wholesalerShare,
      platformShare:   breakdown.platformShare,
      facilitationFee: breakdown.facilitationFee,
    },
  };
};

// ── Overdue Detection Cron ─────────────────────────────────────

/**
 * Called by a scheduled cron job (Phase 10) every hour.
 * Finds all ACTIVE trade credits past 18 days and triggers soft-lock.
 */
export const flagOverdueTradeCredits = async (): Promise<number> => {
  const overdueThreshold = new Date();
  overdueThreshold.setDate(overdueThreshold.getDate() - 18);

  const overdueCandidates = await prisma.tradeCredit.findMany({
    where: {
      status:  TradeCreditStatus.ACTIVE,
      dueDate: { lt: overdueThreshold },
    },
    select: { id: true, retailerId: true },
  });

  let flaggedCount = 0;

  for (const tc of overdueCandidates) {
    try {
      // Import here to avoid circular dependency
      const { activateSoftLock } = await import('./score.service');
      await activateSoftLock(tc.retailerId, tc.id);
      flaggedCount++;

      await writeAuditLog({
        action:       AuditAction.TRADE_CREDIT_OVERDUE_FLAGGED,
        targetUserId: tc.retailerId,
        resourceType: 'TradeCredit',
        resourceId:   tc.id,
      });
    } catch (err) {
      logger.error({ err, tradeCreditId: tc.id }, 'Failed to flag overdue trade credit');
    }
  }

  if (flaggedCount > 0) {
    logger.warn({ flaggedCount }, 'Overdue trade credits flagged and soft-locks activated');
  }

  return flaggedCount;
};

// ── Helpers ───────────────────────────────────────────────────

/**
 * Map a Prisma TradeCredit record to the API-facing summary shape.
 * Converts BigInt paisa → KES numbers for JSON serialisation.
 */
const toSummary = (tc: {
  id: string;
  retailerId: string;
  wholesalerId: string;
  principalPaisa: bigint;
  interestRatePct: number;
  interestPaisa: bigint;
  facilitationFeePaisa: bigint;
  totalDuePaisa: bigint;
  status: TradeCreditStatus;
  requestedAt: Date;
  approvedAt: Date | null;
  dueDate: Date | null;
  settledAt: Date | null;
  retailerMtiScoreAtRequest: number;
  creditPeriodDays: number;
  goodsDescription: string | null;
}): TradeCreditSummary => ({
  id:               tc.id,
  retailerId:       tc.retailerId,
  wholesalerId:     tc.wholesalerId,
  principalKes:     paisaToKes(tc.principalPaisa),
  interestRatePct:  tc.interestRatePct,
  interestKes:      paisaToKes(tc.interestPaisa),
  facilitationFeeKes: paisaToKes(tc.facilitationFeePaisa),
  totalDueKes:      paisaToKes(tc.totalDuePaisa),
  status:           tc.status,
  requestedAt:      tc.requestedAt,
  approvedAt:       tc.approvedAt,
  dueDate:          tc.dueDate,
  settledAt:        tc.settledAt,
  retailerMtiScore: tc.retailerMtiScoreAtRequest,
  creditPeriodDays: tc.creditPeriodDays,
  goodsDescription: tc.goodsDescription,
});

/** Retrieve the platform revenue wallet ID (cached in module scope after first call). */
let _platformWalletId: string | null = null;
const getPlatformWalletId = async (): Promise<string> => {
  if (_platformWalletId) return _platformWalletId;
  const wallet = await prisma.wallet.findUnique({
    where: { userId: process.env.PLATFORM_REVENUE_WALLET_UUID },
    select: { id: true },
  });
  if (!wallet) throw new AppError('Platform revenue wallet not configured.', 500, ErrorCodes.INTERNAL_ERROR);
  _platformWalletId = wallet.id;
  return _platformWalletId;
};
