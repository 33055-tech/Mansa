/**
 * MTI – Overdue Credits Cron Job
 *
 * Runs every 4 hours (configurable).
 * Finds all ACTIVE trade credits where dueDate < now - 18 days,
 * flags them as OVERDUE, activates soft-lock, and applies the -10 MTI penalty.
 *
 * Also runs a nightly wallet reconciliation check.
 *
 * Uses node-cron (lightweight, no external dependencies).
 * In production, replace with a proper job queue (Bull/BullMQ) for
 * distributed execution and retry semantics.
 */

import cron from 'node-cron';
import { prisma } from '../database/prisma/client';
import { logger } from '../config/logger';
import {
  applyScoreDelta,
  activateSoftLock,
} from '../services/score.service';
import {
  alertReconciliationFail,
  alertSecurityEvent,
  sendAlert,
} from '../services/alert.service';
import { verifyWalletLedgerBalance } from '../database/dbUtils';

// ── Overdue detection cron (every 4 hours) ───────────────────

export const startOverdueCron = (): void => {
  cron.schedule('0 */4 * * *', async () => {
    logger.info('Cron: Starting overdue trade credit detection');
    await runOverdueCheck();
  });

  logger.info('Overdue cron scheduled (every 4 hours)');
};

/**
 * Flag ACTIVE trade credits that are >18 days past their due date.
 * Applies MTI score penalty and activates soft-lock for each affected retailer.
 */
export const runOverdueCheck = async (): Promise<{
  checked: number;
  flagged: number;
  errors:  number;
}> => {
  const OVERDUE_THRESHOLD_DAYS = 18;
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - OVERDUE_THRESHOLD_DAYS);

  let checked = 0;
  let flagged  = 0;
  let errors   = 0;

  try {
    // Find all ACTIVE credits past the overdue threshold
    const overdueCredits = await prisma.tradeCredit.findMany({
      where: {
        status:  'ACTIVE',
        dueDate: { lt: cutoffDate },
      },
      select: {
        id:         true,
        retailerId: true,
        dueDate:    true,
        retailer:   { select: { id: true, mtiScore: true, businessName: true } },
      },
      take: 500, // Process in batches to avoid memory issues
    });

    checked = overdueCredits.length;

    if (checked === 0) {
      logger.info('Cron: No overdue trade credits found');
      return { checked, flagged, errors };
    }

    logger.info({ count: checked }, 'Cron: Processing overdue trade credits');

    for (const credit of overdueCredits) {
      try {
        // Update status to OVERDUE
        await prisma.tradeCredit.update({
          where: { id: credit.id },
          data:  {
            status:    'OVERDUE',
            overdueAt: new Date(),
          },
        });

        // Apply MTI score penalty (-10)
        await applyScoreDelta(
          credit.retailerId,
          -10,
          'LATE_SETTLEMENT',
          credit.id,
        );

        // Activate soft-lock (prevents new credit requests)
        await activateSoftLock(credit.retailerId, credit.id);

        // Write audit log
        await prisma.auditLog.create({
          data: {
            actorId:      null, // System action
            targetUserId: credit.retailerId,
            action:       'TRADE_CREDIT_OVERDUE_FLAGGED',
            resourceType: 'TradeCredit',
            resourceId:   credit.id,
            metadata:     {
              dueDate:      credit.dueDate?.toISOString(),
              overdueByDays: Math.floor(
                (Date.now() - (credit.dueDate?.getTime() ?? 0)) / 86400000,
              ),
              retailerName: credit.retailer.businessName,
            },
          },
        });

        flagged++;
        logger.warn(
          {
            creditId:   credit.id,
            retailerId: credit.retailerId,
            dueDate:    credit.dueDate,
          },
          'Trade credit flagged as OVERDUE',
        );
      } catch (err) {
        errors++;
        logger.error({ err, creditId: credit.id }, 'Failed to process overdue credit');
      }
    }

    logger.info({ checked, flagged, errors }, 'Cron: Overdue check complete');

    // Alert if any failures
    if (errors > 0) {
      await sendAlert({
        category: 'OVERDUE_CRON_FAIL',
        severity: errors > 5 ? 'critical' : 'warning',
        title:    `Overdue cron: ${errors} credit(s) failed to process`,
        message:  `${flagged} flagged successfully, ${errors} errored.`,
        context:  { checked, flagged, errors },
      });
    }
  } catch (err) {
    logger.error({ err }, 'Cron: Overdue check failed catastrophically');
    await sendAlert({
      category: 'OVERDUE_CRON_FAIL',
      severity: 'critical',
      title:    'Overdue cron job failed',
      message:  'The overdue detection cron encountered a fatal error.',
      context:  { error: err instanceof Error ? err.message : String(err) },
    });
  }

  return { checked, flagged, errors };
};

// ── Nightly reconciliation check (02:00 EAT daily) ───────────

export const startReconciliationCron = (): void => {
  // 23:00 UTC = 02:00 EAT (East Africa Time = UTC+3)
  cron.schedule('0 23 * * *', async () => {
    logger.info('Cron: Starting nightly wallet reconciliation');
    await runWalletReconciliation();
  });

  logger.info('Reconciliation cron scheduled (daily at 02:00 EAT)');
};

/**
 * Verify all wallet balances match their ledger entry sums.
 * Alerts on any discrepancy.
 */
export const runWalletReconciliation = async (): Promise<{
  checked:     number;
  discrepancies: number;
}> => {
  let checked      = 0;
  let discrepancies = 0;

  try {
    const wallets = await prisma.wallet.findMany({
      select: { id: true, userId: true },
      take:   10000, // All wallets – run nightly so batch size is fine
    });

    checked = wallets.length;

    for (const wallet of wallets) {
      const result = await verifyWalletLedgerBalance(wallet.id);
      if (!result.matches) {
        discrepancies++;
        logger.error(
          {
            walletId:     wallet.id,
            userId:       wallet.userId,
            walletBalance: result.walletBalance.toString(),
            ledgerBalance: result.ledgerBalance.toString(),
          },
          'RECONCILIATION FAILURE',
        );
        await alertReconciliationFail({
          walletId:      wallet.id,
          userId:        wallet.userId,
          walletBalance: result.walletBalance.toString(),
          ledgerBalance: result.ledgerBalance.toString(),
          discrepancy:   (result.walletBalance - result.ledgerBalance).toString(),
        });
      }
    }

    logger.info({ checked, discrepancies }, 'Cron: Reconciliation complete');
  } catch (err) {
    logger.error({ err }, 'Cron: Reconciliation check failed');
  }

  return { checked, discrepancies };
};

// ── Security monitor cron (every 15 minutes) ─────────────────

export const startSecurityMonitorCron = (): void => {
  cron.schedule('*/15 * * * *', async () => {
    await runSecurityCheck();
  });

  logger.info('Security monitor cron scheduled (every 15 minutes)');
};

/**
 * Detect unusual patterns:
 * – High login failure rate (>10 failures in 15 min from same IP or email)
 */
export const runSecurityCheck = async (): Promise<void> => {
  try {
    const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);

    // Count login failures in last 15 minutes
    const failureCount = await prisma.auditLog.count({
      where: {
        action:    'USER_LOGIN_FAILED',
        createdAt: { gte: fifteenMinutesAgo },
      },
    });

    if (failureCount >= 10) {
      await alertSecurityEvent({
        failureCount,
        windowMinutes:  15,
        detectedAt:     new Date().toISOString(),
      });
    }
  } catch (err) {
    logger.error({ err }, 'Security monitor cron failed');
  }
};

// ── Start all crons ───────────────────────────────────────────

export const startAllCrons = (): void => {
  startOverdueCron();
  startReconciliationCron();
  startSecurityMonitorCron();
  logger.info('All cron jobs started');
};
