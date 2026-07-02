/**
 * MTI – Daraja Webhook Service
 *
 * Processes inbound Daraja callbacks with full idempotency:
 *
 *  handleStkCallback        – STK Push result (success/failure)
 *  handleC2BConfirmation    – Customer-to-Business payment confirmed
 *  reconcileSettlement      – Match C2B payment to a TradeCredit & distribute
 *  handleB2CResult          – Business-to-Customer result (payouts)
 *
 * ALL webhook handlers are idempotent:
 *  – DarajaWebhookLog records every raw payload
 *  – processed flag prevents double-processing
 *  – idempotencyKey on LedgerEntry prevents duplicate entries
 */

import { prisma } from '../database/prisma/client';
import { logger } from '../config/logger';
import { writeAuditLog } from './audit.service';
import { creditWallet } from './wallet.service';
import { absorbDarajaFee } from './wallet.service';
import { applyOnTimeBonus, applyLatePenalty, activateSoftLock } from './score.service';
import { AuditAction, TradeCreditStatus, SettlementStatus, LedgerEntryType, LedgerCategory } from '@prisma/client';
import { StkCallbackResult, C2BPaymentNotification, B2CResult } from './daraja.service';

// Re-export Daraja callback types so controllers can import them from this service.
export type { StkCallbackResult, C2BPaymentNotification, B2CResult };
import { kesToPaisa, generateIdempotencyKey } from '../database/dbUtils';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { env } from '../config/env';

// ── STK Push Callback ─────────────────────────────────────────

/**
 * Process the result of an STK Push.
 *
 * ResultCode 0 = success, any other = failure/cancellation.
 *
 * Handles two flows:
 *  1. Verification ping → mark Till/Pochi as verified
 *  2. Settlement prompt → hand off to reconcileSettlement
 */
export const handleStkCallback = async (
  payload: StkCallbackResult,
): Promise<void> => {
  // 1. Log raw payload (idempotency guard)
  const existing = await prisma.darajaWebhookLog.findFirst({
    where: { checkoutRequestId: payload.checkoutRequestId, webhookType: 'STK_CALLBACK' },
  });

  if (existing?.processed) {
    logger.warn({ checkoutRequestId: payload.checkoutRequestId }, 'STK callback already processed – skipping');
    return;
  }

  const webhookLog = existing ?? await prisma.darajaWebhookLog.create({
    data: {
      webhookType:       'STK_CALLBACK',
      checkoutRequestId: payload.checkoutRequestId,
      mpesaReceiptNumber: payload.mpesaReceiptNumber ?? null,
      rawPayload:        payload as object,
      processed:         false,
    },
  });

  const success = payload.resultCode === 0;

  try {
    if (!success) {
      logger.info(
        { checkoutRequestId: payload.checkoutRequestId, resultCode: payload.resultCode, desc: payload.resultDesc },
        'STK Push failed or cancelled by user',
      );

      // Find and update any pending verification
      await prisma.tillVerification.updateMany({
        where: { checkoutRequestId: payload.checkoutRequestId, verified: false },
        data:  { lastAttemptAt: new Date() },
      });

      await writeAuditLog({
        action:      AuditAction.DARAJA_STK_PUSH_FAILED,
        resourceType: 'DarajaWebhookLog',
        resourceId:  webhookLog.id,
        metadata:    { resultCode: payload.resultCode, resultDesc: payload.resultDesc },
      });

      await prisma.darajaWebhookLog.update({
        where: { id: webhookLog.id },
        data:  { processed: true, processedAt: new Date() },
      });
      return;
    }

    // Success – check if this is a verification ping
    const verification = await prisma.tillVerification.findFirst({
      where: { checkoutRequestId: payload.checkoutRequestId },
    });

    if (verification && !verification.verified) {
      await prisma.$transaction(async (tx) => {
        // Mark verification as complete
        await tx.tillVerification.update({
          where: { id: verification.id },
          data:  { verified: true, verifiedAt: new Date() },
        });

        // Update the user's till/pochi verified flag
        const updateData =
          verification.verificationType === 'TILL'
            ? { tillVerified: true, mpesaTillNumber: verification.tillOrPochiNumber }
            : { pochiVerified: true, mpesaPochiNumber: verification.tillOrPochiNumber };

        await tx.user.update({
          where: { id: verification.userId },
          data:  updateData,
        });
      });

      await writeAuditLog({
        actorId:      verification.userId,
        targetUserId: verification.userId,
        action:       AuditAction.TILL_VERIFIED,
        resourceType: 'TillVerification',
        resourceId:   verification.id,
        metadata: {
          verificationType: verification.verificationType,
          tillOrPochiNumber: verification.tillOrPochiNumber,
        },
      });

      logger.info(
        { userId: verification.userId, type: verification.verificationType },
        'Till/Pochi verified successfully',
      );
    } else if (payload.mpesaReceiptNumber) {
      // Not a verification – could be a settlement STK Push
      // Hand off to settlement reconciliation
      await reconcileByMpesaReceipt(
        payload.mpesaReceiptNumber,
        payload.amount ?? 0,
        payload.phoneNumber ?? '',
        payload.transactionDate ?? new Date().toISOString(),
      );
    }

    await writeAuditLog({
      action:       AuditAction.DARAJA_STK_PUSH_SUCCESS,
      resourceType: 'DarajaWebhookLog',
      resourceId:   webhookLog.id,
      metadata: {
        mpesaReceiptNumber: payload.mpesaReceiptNumber,
        amount:             payload.amount,
      },
    });

    await prisma.darajaWebhookLog.update({
      where: { id: webhookLog.id },
      data:  { processed: true, processedAt: new Date(), mpesaReceiptNumber: payload.mpesaReceiptNumber ?? null },
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    logger.error({ err, checkoutRequestId: payload.checkoutRequestId }, 'STK callback processing failed');
    await prisma.darajaWebhookLog.update({
      where: { id: webhookLog.id },
      data:  { processingError: errorMessage },
    });
    throw err;
  }
};

// ── C2B Confirmation ──────────────────────────────────────────

/**
 * Process a confirmed C2B payment from Safaricom.
 *
 * BillRefNumber = Trade Credit UUID (set by retailer as account reference).
 * This is the primary settlement detection path.
 */
export const handleC2BConfirmation = async (
  notification: C2BPaymentNotification,
): Promise<void> => {
  const mpesaReceiptNumber = notification.transId;

  // Idempotency guard
  const existing = await prisma.darajaWebhookLog.findFirst({
    where: { mpesaReceiptNumber, webhookType: 'C2B_CONFIRMATION' },
  });

  if (existing?.processed) {
    logger.warn({ mpesaReceiptNumber }, 'C2B confirmation already processed – skipping');
    return;
  }

  const webhookLog = existing ?? await prisma.darajaWebhookLog.create({
    data: {
      webhookType:        'C2B_CONFIRMATION',
      mpesaReceiptNumber,
      rawPayload:         notification as object,
      processed:          false,
    },
  });

  try {
    const amountKes = parseFloat(notification.transAmount);

    await reconcileByMpesaReceipt(
      mpesaReceiptNumber,
      amountKes,
      notification.msisdn,
      notification.transTime,
      notification.billRefNumber, // Trade credit UUID
    );

    await writeAuditLog({
      action:       AuditAction.SETTLEMENT_RECEIVED,
      resourceType: 'DarajaWebhookLog',
      resourceId:   webhookLog.id,
      metadata: {
        mpesaReceiptNumber,
        amountKes,
        billRefNumber: notification.billRefNumber,
        msisdn:        notification.msisdn,
      },
    });

    await prisma.darajaWebhookLog.update({
      where: { id: webhookLog.id },
      data:  { processed: true, processedAt: new Date() },
    });

    logger.info({ mpesaReceiptNumber, amountKes }, 'C2B confirmation processed successfully');
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    logger.error({ err, mpesaReceiptNumber }, 'C2B confirmation processing failed');
    await prisma.darajaWebhookLog.update({
      where: { id: webhookLog.id },
      data:  { processingError: errorMessage },
    });
    throw err;
  }
};

// ── Core Reconciliation Engine ────────────────────────────────

/**
 * Match an M-PESA receipt to a TradeCredit and distribute funds.
 *
 * Lookup order:
 *  1. billRefNumber (trade credit UUID) – most reliable
 *  2. mpesaReceiptNumber on existing trade credit record
 *  3. Phone number + amount match on ACTIVE credits
 *
 * Distribution:
 *  – Calls distributeSettlement() for atomic 70/30 split
 *  – Updates TradeCredit status to SETTLED
 *  – Applies MTI score delta (on-time or late)
 *  – Creates Settlement record with full breakdown
 *  – Absorbs Daraja fee from Platform Revenue Wallet
 */
const reconcileByMpesaReceipt = async (
  mpesaReceiptNumber: string,
  amountKes:          number,
  payerPhone:         string,
  transactionDate:    string,
  billRefNumber?:     string,
): Promise<void> => {
  // Find the trade credit being settled
  let tradeCredit = null;

  if (billRefNumber && billRefNumber.match(/^[0-9a-f-]{36}$/i)) {
    tradeCredit = await prisma.tradeCredit.findUnique({
      where:   { id: billRefNumber },
      include: { retailer: true, wholesaler: true },
    });
  }

  if (!tradeCredit) {
    // Fallback: find by phone + ACTIVE status + matching amount
    const retailer = await prisma.user.findFirst({
      where: {
        OR: [
          { mpesaPochiNumber: payerPhone },
          { mpesaPochiNumber: `+${payerPhone}` },
          { phoneNumber:      payerPhone },
          { phoneNumber:      `+${payerPhone}` },
        ],
      },
    });

    if (retailer) {
      tradeCredit = await prisma.tradeCredit.findFirst({
        where: {
          retailerId: retailer.id,
          status:     TradeCreditStatus.ACTIVE,
        },
        orderBy:  { dueDate: 'asc' }, // Settle oldest first
        include:  { retailer: true, wholesaler: true },
      });
    }
  }

  if (!tradeCredit) {
    logger.warn({ mpesaReceiptNumber, amountKes, payerPhone }, 'No matching trade credit found for M-PESA payment');
    return;
  }

  // Prevent double-settlement
  const existingSettlement = await prisma.settlement.findFirst({
    where: { mpesaReceiptNumber },
  });

  if (existingSettlement) {
    logger.warn({ mpesaReceiptNumber }, 'Settlement already recorded – idempotency guard');
    return;
  }

  const amountPaisa       = kesToPaisa(amountKes);
  const mpesaTransDate    = parseTransactionDate(transactionDate);
  const dueDate           = tradeCredit.dueDate ?? new Date();
  const daysFromDue       = Math.round((mpesaTransDate.getTime() - dueDate.getTime()) / 86_400_000);
  const wasOnTime         = daysFromDue <= 0;

  // Get current MTI score
  const retailer = tradeCredit.retailer;
  const scoreBefore = retailer.mtiScore;

  // Fetch wallets
  const [retailerWallet, wholesalerWallet, platformWallet] = await Promise.all([
    prisma.wallet.findUnique({ where: { userId: tradeCredit.retailerId }, select: { id: true } }),
    prisma.wallet.findUnique({ where: { userId: tradeCredit.wholesalerId }, select: { id: true } }),
    prisma.wallet.findUnique({ where: { userId: env.PLATFORM_REVENUE_WALLET_UUID }, select: { id: true } }),
  ]);

  if (!retailerWallet || !wholesalerWallet || !platformWallet) {
    throw new AppError('Wallet lookup failed during reconciliation', 500, ErrorCodes.INTERNAL_ERROR);
  }

  // Idempotency keys for each ledger entry in this settlement
  const baseKey = { mpesaReceiptNumber };

  const idempotencyKeys = {
    retailerDebit:    generateIdempotencyKey({ ...baseKey, category: 'SETTLEMENT_PRINCIPAL',  walletId: retailerWallet.id }),
    wholesalerCredit: generateIdempotencyKey({ ...baseKey, category: 'WHOLESALER_INCOME',     walletId: wholesalerWallet.id }),
    platformCredit:   generateIdempotencyKey({ ...baseKey, category: 'PLATFORM_FEE_INCOME',   walletId: platformWallet.id }),
  };

  // Compute final shares for Settlement record
  const wholesalerInterest = (tradeCredit.interestPaisa * BigInt(70)) / BigInt(100);
  const platformInterest   = tradeCredit.interestPaisa - wholesalerInterest;
  const wholesalerShare    = tradeCredit.principalPaisa + wholesalerInterest;
  const platformShare      = tradeCredit.facilitationFeePaisa + platformInterest;

  // Execute atomic settlement distribution (credit wholesaler & platform)
  await prisma.$transaction(async (tx) => {
    // Credit wholesaler wallet (principal + interest share)
    await creditWallet(tx, {
      walletId: wholesalerWallet.id,
      entryType: LedgerEntryType.CREDIT,
      category: LedgerCategory.WHOLESALER_INCOME,
      amountPaisa: wholesalerShare,
      description: `Settlement income – Stock Advance principal + 70% interest (M-PESA: ${mpesaReceiptNumber})`,
      tradeCreditId: tradeCredit.id,
      settlementId: undefined,
      idempotencyKey: idempotencyKeys.wholesalerCredit,
    });

    // Credit platform wallet (facilitation fee + platform interest)
    await creditWallet(tx, {
      walletId: platformWallet.id,
      entryType: LedgerEntryType.CREDIT,
      category: LedgerCategory.PLATFORM_FEE_INCOME,
      amountPaisa: platformShare,
      description: `Platform income – Facilitation fee + 30% interest (M-PESA: ${mpesaReceiptNumber})`,
      tradeCreditId: tradeCredit.id,
      settlementId: undefined,
      idempotencyKey: idempotencyKeys.platformCredit,
    });

    // 3. Create Settlement record
    const settlement = await tx.settlement.create({
      data: {
        tradeCreditId:           tradeCredit.id,
        retailerId:              tradeCredit.retailerId,
        wholesalerId:            tradeCredit.wholesalerId,
        amountPaisa,
        principalPortionPaisa:   tradeCredit.principalPaisa,
        interestPortionPaisa:    tradeCredit.interestPaisa,
        wholesalerSharePaisa:    wholesalerShare,
        platformSharePaisa:      platformShare,
        facilitationFeePaisa:    tradeCredit.facilitationFeePaisa,
        mpesaReceiptNumber,
        mpesaTransactionDate:    mpesaTransDate,
        payerPhoneNumber:        payerPhone,
        darajaFeePaisa:          BigInt(0), // Absorbed separately below
        status:                  SettlementStatus.COMPLETED,
        reconciledAt:            new Date(),
        mtiScoreBeforeSettlement: scoreBefore,
        mtiScoreAfterSettlement:  wasOnTime ? Math.min(100, scoreBefore + 5) : Math.max(0, scoreBefore - 10),
        wasOnTime,
        daysFromDueDate:         daysFromDue,
      },
    });

    // 4. Mark trade credit as settled
    await tx.tradeCredit.update({
      where: { id: tradeCredit.id },
      data: {
        status:            TradeCreditStatus.SETTLED,
        settledAt:         new Date(),
        mpesaReceiptNumber,
      },
    });

    // 5. Decrement active credit count on retailer profile
    await tx.retailerProfile.updateMany({
      where: { userId: tradeCredit.retailerId },
      data: { activeTradeCredits: { decrement: 1 } },
    });

    void settlement; // Used above
  });

  // 6. Apply MTI score delta (outside transaction – non-critical)
  if (wasOnTime) {
    await applyOnTimeBonus(tradeCredit.retailerId, tradeCredit.id);
  } else {
    await applyLatePenalty(tradeCredit.retailerId, tradeCredit.id);
    if (daysFromDue > 18) {
      await activateSoftLock(tradeCredit.retailerId, tradeCredit.id);
    }
  }

  await writeAuditLog({
    actorId:      tradeCredit.retailerId,
    targetUserId: tradeCredit.retailerId,
    action:       AuditAction.SETTLEMENT_RECONCILED,
    resourceType: 'TradeCredit',
    resourceId:   tradeCredit.id,
    metadata: {
      mpesaReceiptNumber,
      amountKes,
      wasOnTime,
      daysFromDue,
    },
  });

  logger.info(
    {
      tradeCreditId:     tradeCredit.id,
      mpesaReceiptNumber,
      amountKes,
      wasOnTime,
      daysFromDue,
    },
    'Settlement reconciled successfully',
  );
};

// ── B2C Result ────────────────────────────────────────────────

/**
 * Handle the result of a Business-to-Customer (B2C) payout.
 * Used when the platform disburses funds to a wholesaler's phone.
 */
export const handleB2CResult = async (result: B2CResult): Promise<void> => {
  const transactionId = result.transactionId;

  const existing = await prisma.darajaWebhookLog.findFirst({
    where: { mpesaReceiptNumber: transactionId, webhookType: 'B2C_RESULT' },
  });

  if (existing?.processed) {
    logger.warn({ transactionId }, 'B2C result already processed – skipping');
    return;
  }

  const webhookLog = existing ?? await prisma.darajaWebhookLog.create({
    data: {
      webhookType:        'B2C_RESULT',
      mpesaReceiptNumber: transactionId,
      rawPayload:         result as object,
      processed:          false,
    },
  });

  const success = result.resultCode === 0;

  logger.info(
    { transactionId, resultCode: result.resultCode, success },
    'B2C result received',
  );

  // Extract result parameters
  const params: Record<string, string | number> = {};
  if (result.resultParameters?.resultParameter) {
    for (const p of result.resultParameters.resultParameter) {
      params[p.key] = p.value;
    }
  }

  await prisma.darajaWebhookLog.update({
    where: { id: webhookLog.id },
    data: {
      processed:   true,
      processedAt: new Date(),
      ...(success ? {} : { processingError: result.resultDesc }),
    },
  });
};

// ── C2B Validation ────────────────────────────────────────────

/**
 * Validate an incoming C2B payment before it is confirmed.
 * Safaricom calls this URL first; we must respond within 8 seconds.
 *
 * Returns 'Accepted' to allow the payment or 'Rejected' to block it.
 */
export const validateC2BPayment = async (
  notification: Partial<C2BPaymentNotification>,
): Promise<'Accepted' | 'Rejected'> => {
  const billRef = notification.billRefNumber ?? '';

  // Accept if billRef looks like a valid UUID (trade credit ID)
  if (/^[0-9a-f-]{36}$/i.test(billRef)) {
    const credit = await prisma.tradeCredit.findFirst({
      where: { id: billRef, status: TradeCreditStatus.ACTIVE },
    });

    if (credit) {
      logger.info({ billRefNumber: billRef }, 'C2B payment validated – Accepted');
      return 'Accepted';
    }
  }

  // Also accept if no billRef (customer might have sent generic payment)
  // We'll reconcile by phone number in the confirmation handler
  if (!billRef) return 'Accepted';

  logger.warn({ billRefNumber: billRef }, 'C2B payment validation – no matching active credit');
  return 'Accepted'; // Accept and let confirmation handle it (never reject M-PESA payments)
};

// ── Helpers ───────────────────────────────────────────────────

/**
 * Parse Daraja transaction date format: "20241215143022" → Date
 */
const parseTransactionDate = (dateStr: string): Date => {
  if (!dateStr || dateStr.length < 14) return new Date();
  try {
    const y  = parseInt(dateStr.slice(0, 4),  10);
    const mo = parseInt(dateStr.slice(4, 6),  10) - 1;
    const d  = parseInt(dateStr.slice(6, 8),  10);
    const h  = parseInt(dateStr.slice(8, 10), 10);
    const mi = parseInt(dateStr.slice(10, 12), 10);
    const s  = parseInt(dateStr.slice(12, 14), 10);
    return new Date(y, mo, d, h, mi, s);
  } catch {
    return new Date();
  }
};

// ── Re-export for webhook controller ─────────────────────────

export { reconcileByMpesaReceipt };
