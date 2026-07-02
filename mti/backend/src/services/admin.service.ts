/**
 * MTI – Admin Service
 *
 * All Super-Admin business logic:
 * – User listing with filters and pagination
 * – User detail with full trade credit history
 * – User suspension and reinstatement
 * – MTI score override (with mandatory reason)
 * – Platform-wide statistics dashboard
 * – Audit log querying with filters
 * – Elasticsearch user search
 *
 * Every sensitive admin action writes to audit_logs and
 * broadcasts in real-time via Socket.io.
 */

import { AuditAction, UserRole, UserStatus, TradeCreditStatus } from '@prisma/client';
import { prisma } from '../database/prisma/client';
import { cacheGet, cacheSet, cacheDel, CACHE_TTL } from '../config/redis';
import { writeAuditLog } from './audit.service';
import { broadcastScoreOverride, broadcastToAdmins, SOCKET_EVENTS } from '../config/socket';
import { searchUsers, indexUser } from '../database/elasticsearch/indices';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { paisaToKes } from '../database/dbUtils';
import { logger } from '../config/logger';

// ── Types ─────────────────────────────────────────────────────

export interface AdminUserListQuery {
  role?:     UserRole;
  status?:   UserStatus;
  county?:   string;
  minScore?: number;
  maxScore?: number;
  search?:   string;
  page?:     number;
  limit?:    number;
}

export interface AdminUserSummary {
  id:           string;
  email:        string;
  fullName:     string;
  businessName: string;
  role:         UserRole;
  status:       UserStatus;
  county:       string;
  mtiScore:     number;
  twoFaEnabled: boolean;
  emailVerified: boolean;
  tillVerified: boolean;
  createdAt:    Date;
  lastLoginAt:  Date | null;
}

export interface AdminUserDetail extends AdminUserSummary {
  phoneNumber:       string;
  subCounty?:        string | null;
  latitude?:         number | null;
  longitude?:        number | null;
  mpesaTillNumber?:  string | null;
  mpesaPochiNumber?: string | null;
  wallet?: {
    id:           string;
    balanceKes:   number;
    lockedKes:    number;
    availableKes: number;
  } | null;
  activeTradeCredits:  number;
  totalTradeCredits:   number;
  settledTradeCredits: number;
  overdueTradeCredits: number;
  softLockActive:      boolean;
  mtiScoreHistory:     Array<{
    delta:        number;
    reason:       string;
    createdAt:    Date;
  }>;
}

export interface PlatformStats {
  users: {
    total:        number;
    retailers:    number;
    wholesalers:  number;
    admins:       number;
    active:       number;
    suspended:    number;
  };
  tradeCredits: {
    total:         number;
    active:        number;
    settled:       number;
    overdue:       number;
    pending:       number;
    totalValueKes: number;
  };
  settlements: {
    total:             number;
    totalAmountKes:    number;
    wholesalerShareKes: number;
    platformShareKes:  number;
    last30DaysCount:   number;
    last30DaysKes:     number;
  };
  scores: {
    averageMtiScore: number;
    softLockedCount: number;
    tier1Count:      number;   // 0–40
    tier2Count:      number;   // 41–70
    tier3Count:      number;   // 71–90
    tier4Count:      number;   // 91–100
  };
}

// ── User Listing ──────────────────────────────────────────────

export const listUsers = async (
  query: AdminUserListQuery,
): Promise<{ users: AdminUserSummary[]; total: number; page: number; limit: number }> => {
  const { role, status, county, minScore, maxScore, page = 1, limit = 20 } = query;

  const where = {
    ...(role   ? { role }   : {}),
    ...(status ? { status } : {}),
    ...(county ? { county } : {}),
    deletedAt: null,
    ...(minScore !== undefined || maxScore !== undefined
      ? {
          mtiScore: {
            ...(minScore !== undefined ? { gte: minScore } : {}),
            ...(maxScore !== undefined ? { lte: maxScore } : {}),
          },
        }
      : {}),
  };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: {
        id: true, email: true, fullName: true, businessName: true,
        role: true, status: true, county: true, mtiScore: true,
        twoFaEnabled: true, emailVerified: true, tillVerified: true,
        createdAt: true, lastLoginAt: true,
      },
      orderBy: { createdAt: 'desc' },
      skip:    (page - 1) * limit,
      take:    limit,
    }),
    prisma.user.count({ where }),
  ]);

  return { users, total, page, limit };
};

// ── User Detail ───────────────────────────────────────────────

export const getUserDetail = async (userId: string): Promise<AdminUserDetail> => {
  const user = await prisma.user.findUnique({
    where: { id: userId, deletedAt: null },
    include: {
      wallet:         true,
      retailerProfile: { select: { activeTradeCredits: true, softLockActive: true } },
      mtiScoreHistory: {
        orderBy: { createdAt: 'desc' },
        take:    20,
        select:  { delta: true, reason: true, createdAt: true },
      },
    },
  });

  if (!user) throw new AppError('User not found.', 404, ErrorCodes.NOT_FOUND);

  // Count trade credits by status
  const [totalTC, activeTC, settledTC, overdueTC] = await Promise.all([
    prisma.tradeCredit.count({ where: { retailerId: userId } }),
    prisma.tradeCredit.count({ where: { retailerId: userId, status: TradeCreditStatus.ACTIVE } }),
    prisma.tradeCredit.count({ where: { retailerId: userId, status: TradeCreditStatus.SETTLED } }),
    prisma.tradeCredit.count({ where: { retailerId: userId, status: TradeCreditStatus.OVERDUE } }),
  ]);

  const balancePaisa   = user.wallet?.balancePaisa   ?? BigInt(0);
  const lockedPaisa    = user.wallet?.lockedPaisa    ?? BigInt(0);
  const availablePaisa = balancePaisa - lockedPaisa;

  return {
    id:           user.id,
    email:        user.email,
    phoneNumber:  user.phoneNumber,
    fullName:     user.fullName,
    businessName: user.businessName,
    role:         user.role,
    status:       user.status,
    county:       user.county,
    subCounty:    user.subCounty,
    latitude:     user.latitude,
    longitude:    user.longitude,
    mtiScore:     user.mtiScore,
    twoFaEnabled: user.twoFaEnabled,
    emailVerified: user.emailVerified,
    tillVerified:  user.tillVerified,
    mpesaTillNumber:  user.mpesaTillNumber,
    mpesaPochiNumber: user.mpesaPochiNumber,
    createdAt:    user.createdAt,
    lastLoginAt:  user.lastLoginAt,
    wallet: user.wallet
      ? {
          id:           user.wallet.id,
          balanceKes:   paisaToKes(balancePaisa),
          lockedKes:    paisaToKes(lockedPaisa),
          availableKes: paisaToKes(availablePaisa),
        }
      : null,
    activeTradeCredits:  activeTC,
    totalTradeCredits:   totalTC,
    settledTradeCredits: settledTC,
    overdueTradeCredits: overdueTC,
    softLockActive:      user.retailerProfile?.softLockActive ?? false,
    mtiScoreHistory:     user.mtiScoreHistory,
  };
};

// ── User Suspension / Reinstatement ──────────────────────────

export const suspendUser = async (
  userId: string,
  adminId: string,
  reason: string,
): Promise<void> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, status: true, role: true },
  });

  if (!user) throw new AppError('User not found.', 404, ErrorCodes.NOT_FOUND);
  if (user.role === UserRole.SUPER_ADMIN) {
    throw new AppError('Cannot suspend a Super-Admin.', 403, ErrorCodes.FORBIDDEN);
  }
  if (user.status === UserStatus.SUSPENDED) {
    throw new AppError('User is already suspended.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  await prisma.user.update({
    where: { id: userId },
    data:  { status: UserStatus.SUSPENDED },
  });

  await writeAuditLog({
    actorId:      adminId,
    targetUserId: userId,
    action:       AuditAction.USER_SUSPENDED,
    resourceType: 'User',
    resourceId:   userId,
    metadata:     { reason },
  });

  broadcastToAdmins(SOCKET_EVENTS.USER_SUSPENDED, { userId, adminId, reason, suspendedAt: new Date() });
  logger.info({ userId, adminId, reason }, 'User suspended');
};

export const reinstateUser = async (
  userId: string,
  adminId: string,
  reason: string,
): Promise<void> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, status: true },
  });

  if (!user) throw new AppError('User not found.', 404, ErrorCodes.NOT_FOUND);
  if (user.status !== UserStatus.SUSPENDED) {
    throw new AppError('User is not suspended.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  await prisma.user.update({
    where: { id: userId },
    data:  { status: UserStatus.ACTIVE },
  });

  await writeAuditLog({
    actorId:      adminId,
    targetUserId: userId,
    action:       AuditAction.USER_REINSTATED,
    resourceType: 'User',
    resourceId:   userId,
    metadata:     { reason },
  });

  broadcastToAdmins(SOCKET_EVENTS.USER_REINSTATED, { userId, adminId, reason, reinstatedAt: new Date() });
  logger.info({ userId, adminId, reason }, 'User reinstated');
};

// ── MTI Score Override ────────────────────────────────────────

export const overrideMtiScore = async (
  userId: string,
  adminId: string,
  newScore: number,
  reason: string,
): Promise<{ oldScore: number; newScore: number }> => {
  if (newScore < 0 || newScore > 100) {
    throw new AppError('MTI score must be between 0 and 100.', 400, ErrorCodes.VALIDATION_ERROR);
  }
  if (!reason || reason.trim().length < 10) {
    throw new AppError('Override reason must be at least 10 characters.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, mtiScore: true, businessName: true, role: true },
  });

  if (!user) throw new AppError('User not found.', 404, ErrorCodes.NOT_FOUND);
  if (user.role !== UserRole.RETAILER) {
    throw new AppError('MTI score only applies to Retailers.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  const oldScore = user.mtiScore;
  const delta    = newScore - oldScore;

  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data:  { mtiScore: newScore, mtiScoreUpdatedAt: new Date() },
    }),
    prisma.mtiScoreHistory.create({
      data: {
        userId,
        scoreBefore: oldScore,
        scoreAfter:  newScore,
        delta,
        reason:      `ADMIN_OVERRIDE: ${reason}`,
        adminId,
      },
    }),
  ]);

  // Invalidate score cache
  await cacheDel(`mti_score:${userId}`);

  await writeAuditLog({
    actorId:      adminId,
    targetUserId: userId,
    action:       AuditAction.MTI_SCORE_OVERRIDE,
    resourceType: 'User',
    resourceId:   userId,
    metadata:     { oldScore, newScore, delta, reason },
  });

  broadcastScoreOverride({
    userId,
    businessName: user.businessName,
    oldScore,
    newScore,
    reason,
    adminId,
    overriddenAt: new Date(),
  });

  // Re-index in Elasticsearch
  const updatedUser = await prisma.user.findUnique({ where: { id: userId } });
  if (updatedUser) {
    await indexUser({
      id:           updatedUser.id,
      fullName:     updatedUser.fullName,
      businessName: updatedUser.businessName,
      email:        updatedUser.email,
      phoneNumber:  updatedUser.phoneNumber,
      role:         updatedUser.role,
      status:       updatedUser.status,
      county:       updatedUser.county,
      mtiScore:     updatedUser.mtiScore,
      createdAt:    updatedUser.createdAt,
    }).catch((err) => logger.error({ err }, 'Failed to reindex user after score override'));
  }

  logger.info({ userId, adminId, oldScore, newScore, reason }, 'MTI score overridden');
  return { oldScore, newScore };
};

// ── Platform Statistics ───────────────────────────────────────

const STATS_CACHE_KEY = 'admin:platform_stats';
const STATS_CACHE_TTL = 60; // 1 minute

export const getPlatformStats = async (): Promise<PlatformStats> => {
  const cached = await cacheGet<PlatformStats>(STATS_CACHE_KEY);
  if (cached) return cached;

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    totalUsers, retailers, wholesalers, admins, activeUsers, suspendedUsers,
    totalTC, activeTC, settledTC, overdueTC, pendingTC,
    tcValueResult,
    totalSettlements, settlementTotals, recentSettlements,
    avgScore, softLocked,
    tier1, tier2, tier3, tier4,
  ] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.user.count({ where: { role: UserRole.RETAILER,   deletedAt: null } }),
    prisma.user.count({ where: { role: UserRole.WHOLESALER, deletedAt: null } }),
    prisma.user.count({ where: { role: UserRole.SUPER_ADMIN } }),
    prisma.user.count({ where: { status: UserStatus.ACTIVE,    deletedAt: null } }),
    prisma.user.count({ where: { status: UserStatus.SUSPENDED, deletedAt: null } }),

    prisma.tradeCredit.count(),
    prisma.tradeCredit.count({ where: { status: TradeCreditStatus.ACTIVE  } }),
    prisma.tradeCredit.count({ where: { status: TradeCreditStatus.SETTLED } }),
    prisma.tradeCredit.count({ where: { status: TradeCreditStatus.OVERDUE } }),
    prisma.tradeCredit.count({ where: { status: TradeCreditStatus.PENDING } }),
    prisma.tradeCredit.aggregate({ _sum: { principalPaisa: true } }),

    prisma.settlement.count(),
    prisma.settlement.aggregate({
      _sum: { amountPaisa: true, wholesalerSharePaisa: true, platformSharePaisa: true },
    }),
    prisma.settlement.aggregate({
      where: { createdAt: { gte: thirtyDaysAgo } },
      _count: true,
      _sum:   { amountPaisa: true },
    }),

    prisma.user.aggregate({ where: { role: UserRole.RETAILER }, _avg: { mtiScore: true } }),
    prisma.retailerProfile.count({ where: { softLockActive: true } }),

    prisma.user.count({ where: { role: UserRole.RETAILER, mtiScore: { lte: 40 } } }),
    prisma.user.count({ where: { role: UserRole.RETAILER, mtiScore: { gte: 41, lte: 70 } } }),
    prisma.user.count({ where: { role: UserRole.RETAILER, mtiScore: { gte: 71, lte: 90 } } }),
    prisma.user.count({ where: { role: UserRole.RETAILER, mtiScore: { gte: 91 } } }),
  ]);

  const stats: PlatformStats = {
    users: {
      total: totalUsers, retailers, wholesalers, admins, active: activeUsers, suspended: suspendedUsers,
    },
    tradeCredits: {
      total: totalTC, active: activeTC, settled: settledTC, overdue: overdueTC, pending: pendingTC,
      totalValueKes: paisaToKes(tcValueResult._sum.principalPaisa ?? BigInt(0)),
    },
    settlements: {
      total:              totalSettlements,
      totalAmountKes:     paisaToKes(settlementTotals._sum.amountPaisa         ?? BigInt(0)),
      wholesalerShareKes: paisaToKes(settlementTotals._sum.wholesalerSharePaisa ?? BigInt(0)),
      platformShareKes:   paisaToKes(settlementTotals._sum.platformSharePaisa  ?? BigInt(0)),
      last30DaysCount:    recentSettlements._count,
      last30DaysKes:      paisaToKes(recentSettlements._sum.amountPaisa ?? BigInt(0)),
    },
    scores: {
      averageMtiScore: Math.round(avgScore._avg.mtiScore ?? 50),
      softLockedCount: softLocked,
      tier1Count: tier1, tier2Count: tier2, tier3Count: tier3, tier4Count: tier4,
    },
  };

  await cacheSet(STATS_CACHE_KEY, stats, STATS_CACHE_TTL);

  // Broadcast stats update to all admin dashboards
  broadcastToAdmins(SOCKET_EVENTS.STATS_UPDATE, stats);

  return stats;
};

// ── Audit Log Query ───────────────────────────────────────────

export const getAuditLogs = async (filters: {
  userId?:      string;
  action?:      AuditAction;
  from?:        Date;
  to?:          Date;
  page?:        number;
  limit?:       number;
}): Promise<{ logs: unknown[]; total: number }> => {
  const { userId, action, from, to, page = 1, limit = 50 } = filters;

  const where = {
    ...(userId ? { OR: [{ actorId: userId }, { targetUserId: userId }] } : {}),
    ...(action ? { action } : {}),
    ...(from || to
      ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
  };

  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip:    (page - 1) * limit,
      take:    limit,
      include: {
        actor:      { select: { fullName: true, email: true, role: true } },
        targetUser: { select: { fullName: true, email: true, role: true } },
      },
    }),
    prisma.auditLog.count({ where }),
  ]);

  return { logs, total };
};

// ── Elasticsearch Search ──────────────────────────────────────

export const searchAllUsers = async (
  query:    string,
  filters?: { role?: string; county?: string; status?: string },
  page = 1,
  limit = 20,
): Promise<{ results: unknown[]; total: number }> => {
  const { hits, total } = await searchUsers(
    query,
    filters,
    (page - 1) * limit,
    limit,
  );
  return { results: hits, total };
};
