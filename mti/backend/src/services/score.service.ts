/**
 * MTI – Score Engine
 *
 * The core scoring and capacity logic for the platform.
 *
 * Rules (all from global_config, defaults hardcoded as fallback):
 *   Base score:        50
 *   On-time bonus:    +5
 *   Late penalty:     -10  (>18 days overdue)
 *   Score range:       0–100
 *
 * Capacity by score:
 *   0–40   → max 1 active trade credit
 *   41–70  → max 3
 *   71–90  → max 6
 *   91–100 → max 10
 *
 * Soft-lock:
 *   Any active trade credit >18 days overdue → Soft-Lock.
 *   No new trade credits until all overdue credits are settled.
 */

import { prisma } from '../database/prisma/client';
import { cacheGet, cacheSet, cacheDel, CACHE_TTL } from '../config/redis';
import { logger } from '../config/logger';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import {
  MTI_SCORE_THRESHOLDS,
  CAPACITY_BY_SCORE,
} from '../../shared/src/types';

// ── Types ─────────────────────────────────────────────────────

export interface ScoreCheckResult {
  score: number;
  maxActiveCredits: number;
  activeCredits: number;
  availableCapacity: number;
  softLockActive: boolean;
  canRequestCredit: boolean;
  blockReason?: string;
}

export interface ScoreUpdateResult {
  userId: string;
  scoreBefore: number;
  scoreAfter: number;
  delta: number;
  reason: string;
}

// ── Cache Keys ─────────────────────────────────────────────────
const mtiScoreCacheKey = (userId: string): string => `mti:score:${userId}`;
const capacityCacheKey = (userId: string): string => `mti:capacity:${userId}`;

// ── Capacity Logic ─────────────────────────────────────────────

/**
 * Compute max active trade credits allowed for a given MTI score.
 */
export const getMaxActiveCredits = (score: number): number => {
  for (const tier of CAPACITY_BY_SCORE) {
    if (score >= tier.minScore && score <= tier.maxScore) {
      return tier.maxActiveCredits;
    }
  }
  return 1; // Safe fallback
};

// ── Score Adjustment ───────────────────────────────────────────

/**
 * Clamp a score to the valid 0–100 range.
 */
const clampScore = (score: number): number =>
  Math.min(MTI_SCORE_THRESHOLDS.MAX, Math.max(MTI_SCORE_THRESHOLDS.MIN, score));

/**
 * Apply a score delta to a user and persist the change.
 * Creates an entry in mti_score_history for full audit trail.
 * Invalidates the Redis cache for this user's score.
 *
 * @param userId - UUID of the retailer
 * @param delta  - Positive (bonus) or negative (penalty)
 * @param reason - Human-readable reason (e.g. 'ON_TIME_SETTLEMENT')
 * @param tradeCreditId - Optional: linked trade credit UUID
 * @param adminId       - Optional: set when an admin overrides the score
 */
export const applyScoreDelta = async (
  userId: string,
  delta: number,
  reason: string,
  tradeCreditId?: string,
  adminId?: string,
): Promise<ScoreUpdateResult> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, mtiScore: true },
  });

  if (!user) throw new AppError('User not found.', 404, ErrorCodes.NOT_FOUND);

  const scoreBefore = user.mtiScore;
  const scoreAfter  = clampScore(scoreBefore + delta);
  const actualDelta = scoreAfter - scoreBefore;

  // Atomic: update score + write history
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { mtiScore: scoreAfter, mtiScoreUpdatedAt: new Date() },
    }),
    prisma.mtiScoreHistory.create({
      data: {
        userId,
        scoreBefore,
        scoreAfter,
        delta: actualDelta,
        reason,
        tradeCreditId: tradeCreditId ?? null,
        adminId:       adminId ?? null,
      },
    }),
  ]);

  // Invalidate cached score
  await cacheDel(mtiScoreCacheKey(userId));
  await cacheDel(capacityCacheKey(userId));

  logger.info(
    { userId, scoreBefore, scoreAfter, delta: actualDelta, reason },
    `MTI score updated: ${scoreBefore} → ${scoreAfter} (${actualDelta >= 0 ? '+' : ''}${actualDelta})`,
  );

  return { userId, scoreBefore, scoreAfter, delta: actualDelta, reason };
};

/**
 * Award the on-time settlement bonus (+5).
 */
export const applyOnTimeBonus = (
  userId: string,
  tradeCreditId: string,
): Promise<ScoreUpdateResult> =>
  applyScoreDelta(
    userId,
    MTI_SCORE_THRESHOLDS.ON_TIME_BONUS,
    'ON_TIME_SETTLEMENT',
    tradeCreditId,
  );

/**
 * Apply the late settlement penalty (-10).
 * Triggered when a credit is >18 days past due date.
 */
export const applyLatePenalty = (
  userId: string,
  tradeCreditId: string,
): Promise<ScoreUpdateResult> =>
  applyScoreDelta(
    userId,
    -MTI_SCORE_THRESHOLDS.LATE_PENALTY,
    'LATE_SETTLEMENT',
    tradeCreditId,
  );

// ── Soft-Lock Management ───────────────────────────────────────

/**
 * Activate soft-lock on a retailer.
 * Called when a trade credit goes >18 days overdue.
 * Also flags the TradeCredit as OVERDUE.
 */
export const activateSoftLock = async (
  userId: string,
  tradeCreditId: string,
): Promise<void> => {
  const now = new Date();

  await prisma.$transaction([
    // Mark retailer profile as soft-locked
    prisma.retailerProfile.update({
      where: { userId },
      data: { softLockActive: true, softLockSince: now },
    }),
    // Mark the trade credit as overdue
    prisma.tradeCredit.update({
      where: { id: tradeCreditId },
      data: { status: 'OVERDUE', overdueAt: now },
    }),
  ]);

  // Apply late penalty
  await applyLatePenalty(userId, tradeCreditId);

  // Invalidate capacity cache
  await cacheDel(capacityCacheKey(userId));

  logger.warn(
    { userId, tradeCreditId },
    'Soft-lock activated – retailer cannot request new trade credits',
  );
};

/**
 * Release soft-lock when all overdue credits are settled.
 * Checked automatically after every settlement.
 */
export const checkAndReleaseSoftLock = async (userId: string): Promise<boolean> => {
  // Count remaining overdue credits for this retailer
  const overdueCount = await prisma.tradeCredit.count({
    where: {
      retailerId: userId,
      status: 'OVERDUE',
    },
  });

  if (overdueCount === 0) {
    await prisma.retailerProfile.update({
      where: { userId },
      data: { softLockActive: false, softLockSince: null },
    });

    await cacheDel(capacityCacheKey(userId));

    logger.info({ userId }, 'Soft-lock released – all overdue credits settled');
    return true;
  }

  return false;
};

// ── Capacity Enforcement ───────────────────────────────────────

/**
 * Full capacity check for a retailer before allowing a new trade credit request.
 *
 * Checks (in order):
 * 1. User exists and is an active RETAILER
 * 2. Soft-lock not active (no overdue credits)
 * 3. Active credit count < max allowed for their score
 *
 * @throws AppError with SOFT_LOCK_ACTIVE or CAPACITY_EXCEEDED if blocked
 */
export const checkTradeCreditCapacity = async (
  retailerId: string,
): Promise<ScoreCheckResult> => {
  // Try cache first
  const cached = await cacheGet<ScoreCheckResult>(capacityCacheKey(retailerId));
  if (cached) return cached;

  // Fetch user + retailer profile in one query
  const user = await prisma.user.findUnique({
    where: { id: retailerId },
    select: {
      id:        true,
      role:      true,
      status:    true,
      mtiScore:  true,
      retailerProfile: {
        select: {
          softLockActive:    true,
          activeTradeCredits: true,
        },
      },
    },
  });

  if (!user) throw new AppError('Retailer not found.', 404, ErrorCodes.NOT_FOUND);
  if (user.role !== 'RETAILER') {
    throw new AppError('Only retailers can request trade credits.', 403, ErrorCodes.FORBIDDEN);
  }
  if (user.status !== 'ACTIVE') {
    throw new AppError('Account is not active.', 403, ErrorCodes.FORBIDDEN);
  }

  const profile = user.retailerProfile;
  if (!profile) {
    throw new AppError('Retailer profile not found.', 404, ErrorCodes.NOT_FOUND);
  }

  // Live count from DB (authoritative – cached count may lag)
  const activeCredits = await prisma.tradeCredit.count({
    where: { retailerId, status: { in: ['PENDING', 'ACTIVE'] } },
  });

  const score            = user.mtiScore;
  const maxActiveCredits = getMaxActiveCredits(score);
  const softLockActive   = profile.softLockActive;

  let canRequestCredit = true;
  let blockReason: string | undefined;

  if (softLockActive) {
    canRequestCredit = false;
    blockReason = 'Your account has an overdue trade credit. Please settle all outstanding credits to unlock new requests.';
  } else if (activeCredits >= maxActiveCredits) {
    canRequestCredit = false;
    blockReason = `You have reached your maximum of ${maxActiveCredits} active trade credit${maxActiveCredits === 1 ? '' : 's'} (MTI Score: ${score}). Please settle existing credits to request new ones.`;
  }

  const result: ScoreCheckResult = {
    score,
    maxActiveCredits,
    activeCredits,
    availableCapacity: Math.max(0, maxActiveCredits - activeCredits),
    softLockActive,
    canRequestCredit,
    blockReason,
  };

  // Cache for 30 seconds (capacity changes frequently during active trading)
  await cacheSet(capacityCacheKey(retailerId), result, 30);

  return result;
};

// ── Score History ──────────────────────────────────────────────

/**
 * Retrieve score history for a user (paginated).
 */
export const getScoreHistory = async (
  userId: string,
  page = 1,
  limit = 20,
): Promise<{
  entries: {
    scoreBefore: number;
    scoreAfter:  number;
    delta:       number;
    reason:      string;
    createdAt:   Date;
  }[];
  total:      number;
  totalPages: number;
}> => {
  const skip  = (page - 1) * limit;

  const [entries, total] = await Promise.all([
    prisma.mtiScoreHistory.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      select: {
        scoreBefore: true,
        scoreAfter:  true,
        delta:       true,
        reason:      true,
        createdAt:   true,
      },
    }),
    prisma.mtiScoreHistory.count({ where: { userId } }),
  ]);

  return {
    entries,
    total,
    totalPages: Math.ceil(total / limit),
  };
};

/**
 * Get current MTI score (Redis-cached, 5 min TTL).
 */
export const getMtiScore = async (userId: string): Promise<number> => {
  const cached = await cacheGet<number>(mtiScoreCacheKey(userId));
  if (cached !== null) return cached;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { mtiScore: true },
  });

  const score = user?.mtiScore ?? MTI_SCORE_THRESHOLDS.BASE;
  await cacheSet(mtiScoreCacheKey(userId), score, CACHE_TTL.MTI_SCORE);
  return score;
};
