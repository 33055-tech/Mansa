/**
 * MTI – Wallet Controller
 *
 * HTTP layer for all wallet and ledger operations.
 * All amounts are returned in KES (human-readable) for the API consumer
 * while all storage and computation use BigInt paisa internally.
 *
 * Endpoints:
 *   GET  /api/wallets/balance          – Current user's balance (Redis-cached)
 *   GET  /api/wallets/:userId/balance  – Any user's balance (admin only)
 *   POST /api/wallets/transfer         – Internal wallet-to-wallet transfer
 *   GET  /api/wallets/ledger           – Current user's paginated ledger history
 *   GET  /api/wallets/:userId/ledger   – Any user's ledger (admin only)
 *   GET  /api/wallets/statement        – Formatted statement with summary
 *   POST /api/wallets/lock             – Lock funds (admin / system)
 *   POST /api/wallets/unlock           – Unlock funds (admin / system)
 *   GET  /api/wallets/reconcile        – Verify ledger balance = wallet balance
 */

import { Request, Response, NextFunction } from 'express';
import {
  getWalletBalance,
  internalTransfer,
  getLedgerHistory,
  lockFunds,
  unlockFunds,
  LedgerPage,
} from '../services/wallet.service';
import { prisma } from '../database/prisma/client';
import { writeAuditLog } from '../services/audit.service';
import { AuditAction, LedgerCategory, UserRole } from '@prisma/client';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { AuthenticatedUser } from '../middleware/authenticate';
import { verifyWalletLedgerBalance, kesToPaisa, paisaToKes, formatKes } from '../database/dbUtils';
import { logger } from '../config/logger';

// ── GET /api/wallets/balance ──────────────────────────────────

/**
 * Get the authenticated user's wallet balance.
 * Redis-cached (60 s TTL) — very fast for frequent dashboard reads.
 */
export const getMyBalance = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const balance = await getWalletBalance(user.id);

    res.status(200).json({
      success: true,
      data: {
        walletId:      balance.walletId,
        currency:      balance.currency,
        balanceKes:    balance.balanceKes,
        lockedKes:     balance.lockedKes,
        availableKes:  balance.availableKes,
        balanceFormatted:   formatKes(balance.balancePaisa),
        availableFormatted: formatKes(balance.availablePaisa),
        lastUpdated:   balance.lastUpdated,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/wallets/:userId/balance (admin) ──────────────────

/**
 * Admin-only: get any user's wallet balance by userId.
 */
export const getUserBalance = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { userId } = req.params as { userId: string };
    const actor = req.user as AuthenticatedUser;

    const balance = await getWalletBalance(userId);

    await writeAuditLog({
      actorId: actor.id,
      targetUserId: userId,
      action: AuditAction.ADMIN_VIEWED_LEDGER,
      resourceType: 'Wallet',
      resourceId: balance.walletId,
      req,
    });

    res.status(200).json({
      success: true,
      data: {
        userId,
        walletId:           balance.walletId,
        currency:           balance.currency,
        balanceKes:         balance.balanceKes,
        lockedKes:          balance.lockedKes,
        availableKes:       balance.availableKes,
        balanceFormatted:   formatKes(balance.balancePaisa),
        availableFormatted: formatKes(balance.availablePaisa),
        lastUpdated:        balance.lastUpdated,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/wallets/transfer ────────────────────────────────

/**
 * Internal wallet transfer between two users.
 *
 * Use cases:
 * – Platform absorbing Daraja fees
 * – Admin manual adjustments
 * – Internal credit movements
 *
 * NOT used for M-PESA settlements – those go through the settlement engine (Phase 6).
 */
export const transfer = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const actor = req.user as AuthenticatedUser;
    const {
      fromUserId,
      toUserId,
      amountKes,
      description,
    } = req.body as {
      fromUserId: string;
      toUserId: string;
      amountKes: number;
      description: string;
    };

    // Validate amount
    if (!amountKes || amountKes <= 0) {
      throw new AppError(
        'Transfer amount must be greater than zero.',
        400,
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    if (fromUserId === toUserId) {
      throw new AppError(
        'Cannot transfer to the same wallet.',
        400,
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Fetch both wallets
    const [fromWallet, toWallet] = await Promise.all([
      prisma.wallet.findUnique({
        where: { userId: fromUserId },
        select: { id: true, userId: true, balancePaisa: true, lockedPaisa: true },
      }),
      prisma.wallet.findUnique({
        where: { userId: toUserId },
        select: { id: true, userId: true },
      }),
    ]);

    if (!fromWallet) throw new AppError('Source wallet not found.', 404, ErrorCodes.NOT_FOUND);
    if (!toWallet)   throw new AppError('Destination wallet not found.', 404, ErrorCodes.NOT_FOUND);

    const amountPaisa = kesToPaisa(amountKes);
    const availablePaisa = fromWallet.balancePaisa - fromWallet.lockedPaisa;

    if (availablePaisa < amountPaisa) {
      throw new AppError(
        `Insufficient available balance. Available: ${formatKes(availablePaisa)}, Requested: ${formatKes(amountPaisa)}`,
        400,
        ErrorCodes.WALLET_INSUFFICIENT_FUNDS,
      );
    }

    // Generate deterministic idempotency key
    const idempotencyKey = `transfer:${fromWallet.id}:${toWallet.id}:${amountPaisa}:${Date.now()}`;

    await internalTransfer({
      fromWalletId:   fromWallet.id,
      toWalletId:     toWallet.id,
      amountPaisa,
      category:       LedgerCategory.WALLET_TRANSFER,
      description:    description ?? `Internal transfer of ${formatKes(amountPaisa)}`,
      idempotencyKey,
    });

    await writeAuditLog({
      actorId:      actor.id,
      targetUserId: fromUserId,
      action:       AuditAction.WALLET_DEBITED,
      resourceType: 'Wallet',
      resourceId:   fromWallet.id,
      metadata: {
        toUserId,
        toWalletId:   toWallet.id,
        amountKes,
        description,
      },
      req,
    });

    logger.info(
      { actorId: actor.id, fromUserId, toUserId, amountKes },
      'Internal wallet transfer completed',
    );

    res.status(200).json({
      success: true,
      message: `Transfer of ${formatKes(amountPaisa)} completed successfully.`,
      data: {
        fromUserId,
        toUserId,
        amountKes,
        amountFormatted: formatKes(amountPaisa),
        description,
        idempotencyKey,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/wallets/ledger ───────────────────────────────────

/**
 * Get the authenticated user's paginated ledger history.
 * Supports filtering by category and date range.
 */
export const getMyLedger = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;

    // Get walletId for user
    const wallet = await prisma.wallet.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });

    if (!wallet) throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);

    const page     = Math.max(1, parseInt(String(req.query.page  ?? '1'),  10));
    const limit    = Math.min(100, parseInt(String(req.query.limit ?? '20'), 10));
    const category = req.query.category as LedgerCategory | undefined;
    const from     = req.query.from  ? new Date(String(req.query.from))  : undefined;
    const to       = req.query.to    ? new Date(String(req.query.to))    : undefined;

    const ledger: LedgerPage = await getLedgerHistory(wallet.id, {
      page,
      limit,
      category,
      from,
      to,
    });

    res.status(200).json({
      success: true,
      data: {
        entries:    ledger.entries,
        pagination: {
          page:       ledger.page,
          limit:      ledger.limit,
          total:      ledger.total,
          totalPages: ledger.totalPages,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/wallets/:userId/ledger (admin) ───────────────────

/**
 * Admin-only: get any user's ledger history.
 */
export const getUserLedger = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { userId } = req.params as { userId: string };
    const actor = req.user as AuthenticatedUser;

    const wallet = await prisma.wallet.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!wallet) throw new AppError('Wallet not found for this user.', 404, ErrorCodes.NOT_FOUND);

    const page  = Math.max(1, parseInt(String(req.query.page  ?? '1'),  10));
    const limit = Math.min(100, parseInt(String(req.query.limit ?? '20'), 10));

    const ledger: LedgerPage = await getLedgerHistory(wallet.id, { page, limit });

    await writeAuditLog({
      actorId:      actor.id,
      targetUserId: userId,
      action:       AuditAction.ADMIN_VIEWED_LEDGER,
      resourceType: 'Wallet',
      resourceId:   wallet.id,
      req,
    });

    res.status(200).json({
      success: true,
      data: {
        userId,
        walletId:   wallet.id,
        entries:    ledger.entries,
        pagination: {
          page:       ledger.page,
          limit:      ledger.limit,
          total:      ledger.total,
          totalPages: ledger.totalPages,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/wallets/statement ────────────────────────────────

/**
 * Wallet statement with summary totals – formatted for user-facing display.
 * Groups entries by category and computes totals per type.
 */
export const getMyStatement = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;

    const wallet = await prisma.wallet.findUnique({
      where: { userId: user.id },
      select: { id: true, balancePaisa: true, lockedPaisa: true, currency: true, updatedAt: true },
    });

    if (!wallet) throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);

    // Default: last 30 days
    const to   = new Date();
    const from = new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);

    const ledger = await getLedgerHistory(wallet.id, { page: 1, limit: 500, from, to });

    // Compute summary totals
    let totalCreditsPaisa = BigInt(0);
    let totalDebitsPaisa  = BigInt(0);

    for (const entry of ledger.entries) {
      const amountPaisa = kesToPaisa(entry.amountKes);
      if (entry.entryType === 'CREDIT') {
        totalCreditsPaisa += amountPaisa;
      } else {
        totalDebitsPaisa += amountPaisa;
      }
    }

    res.status(200).json({
      success: true,
      data: {
        statement: {
          period: {
            from:  from.toISOString(),
            to:    to.toISOString(),
          },
          balance: {
            current:           paisaToKes(wallet.balancePaisa),
            locked:            paisaToKes(wallet.lockedPaisa),
            available:         paisaToKes(wallet.balancePaisa - wallet.lockedPaisa),
            currency:          wallet.currency,
            currentFormatted:  formatKes(wallet.balancePaisa),
            availableFormatted: formatKes(wallet.balancePaisa - wallet.lockedPaisa),
          },
          summary: {
            totalCreditsKes:  paisaToKes(totalCreditsPaisa),
            totalDebitsKes:   paisaToKes(totalDebitsPaisa),
            netMovementKes:   paisaToKes(totalCreditsPaisa - totalDebitsPaisa),
            transactionCount: ledger.total,
          },
          entries: ledger.entries,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/wallets/lock (admin/system) ─────────────────────

/**
 * Admin-only: lock a portion of a user's funds.
 * Used when a stock advance is approved to reserve the amount.
 */
export const lockUserFunds = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const actor = req.user as AuthenticatedUser;
    const { userId, amountKes, reason } = req.body as {
      userId: string;
      amountKes: number;
      reason: string;
    };

    if (!amountKes || amountKes <= 0) {
      throw new AppError('Amount must be greater than zero.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    const wallet = await prisma.wallet.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!wallet) throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);

    await lockFunds(wallet.id, kesToPaisa(amountKes));

    await writeAuditLog({
      actorId:      actor.id,
      targetUserId: userId,
      action:       AuditAction.WALLET_DEBITED,
      resourceType: 'Wallet',
      resourceId:   wallet.id,
      metadata:     { action: 'LOCK', amountKes, reason },
      req,
    });

    res.status(200).json({
      success: true,
      message: `${formatKes(kesToPaisa(amountKes))} locked in wallet.`,
      data: { userId, walletId: wallet.id, lockedAmountKes: amountKes },
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/wallets/unlock (admin/system) ───────────────────

/**
 * Admin-only: release previously locked funds.
 */
export const unlockUserFunds = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const actor = req.user as AuthenticatedUser;
    const { userId, amountKes, reason } = req.body as {
      userId: string;
      amountKes: number;
      reason: string;
    };

    const wallet = await prisma.wallet.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!wallet) throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);

    await unlockFunds(wallet.id, kesToPaisa(amountKes));

    await writeAuditLog({
      actorId:      actor.id,
      targetUserId: userId,
      action:       AuditAction.WALLET_CREDITED,
      resourceType: 'Wallet',
      resourceId:   wallet.id,
      metadata:     { action: 'UNLOCK', amountKes, reason },
      req,
    });

    res.status(200).json({
      success: true,
      message: `${formatKes(kesToPaisa(amountKes))} unlocked in wallet.`,
      data: { userId, walletId: wallet.id, unlockedAmountKes: amountKes },
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/wallets/reconcile (admin) ───────────────────────

/**
 * Admin-only: verify that a wallet's stored balance matches
 * the sum of all its ledger entries (double-entry verification).
 */
export const reconcileWallet = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { userId } = req.params as { userId: string };

    const wallet = await prisma.wallet.findUnique({
      where: { userId },
      select: { id: true, balancePaisa: true },
    });

    if (!wallet) throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);

    const result = await verifyWalletLedgerBalance(wallet.id);

    if (!result.matches) {
      logger.error(
        {
          walletId:      wallet.id,
          userId,
          walletBalance: result.walletBalance.toString(),
          ledgerBalance: result.ledgerBalance.toString(),
          discrepancyPaisa: (result.walletBalance - result.ledgerBalance).toString(),
        },
        'RECONCILIATION FAILURE – wallet and ledger balances do not match',
      );
    }

    res.status(200).json({
      success: true,
      data: {
        walletId:             wallet.id,
        userId,
        matches:              result.matches,
        walletBalanceKes:     paisaToKes(result.walletBalance),
        ledgerBalanceKes:     paisaToKes(result.ledgerBalance),
        discrepancyKes:       paisaToKes(result.walletBalance - result.ledgerBalance),
        status:               result.matches ? 'BALANCED' : 'DISCREPANCY_DETECTED',
      },
    });
  } catch (err) {
    next(err);
  }
};
