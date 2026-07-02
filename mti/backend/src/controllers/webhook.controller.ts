/**
 * MTI – Webhook Controller
 *
 * Inbound endpoints for Safaricom Daraja callbacks.
 *
 * CRITICAL: These endpoints must respond within 8 seconds (Safaricom timeout).
 * Pattern: log payload immediately → respond 200 → process asynchronously.
 *
 * POST /api/webhooks/daraja/stk-callback      – STK Push result
 * POST /api/webhooks/daraja/c2b-validation    – C2B pre-payment check
 * POST /api/webhooks/daraja/c2b-confirmation  – C2B payment confirmed
 * POST /api/webhooks/daraja/b2c-result        – B2C payout result
 * POST /api/webhooks/daraja/b2c-timeout       – B2C payout timeout
 */

import { Request, Response } from 'express';
import { logger } from '../config/logger';
import {
  handleStkCallback,
  handleC2BConfirmation,
  handleB2CResult,
  validateC2BPayment,
  StkCallbackResult,
  C2BPaymentNotification,
  B2CResult,
} from '../services/webhook.service';

// ── STK Push Callback ─────────────────────────────────────────

/**
 * POST /api/webhooks/daraja/stk-callback
 *
 * Safaricom sends this after the customer responds to the STK Push:
 * – ResultCode 0 = payment accepted
 * – ResultCode 1032 = cancelled by user
 * – Other codes = various failure reasons
 */
export const stkCallback = async (req: Request, res: Response): Promise<void> => {
  // Acknowledge immediately – process asynchronously
  res.status(200).json({ ResultCode: 0, ResultDesc: 'Accepted' });

  const body = req.body as {
    Body?: {
      stkCallback?: {
        MerchantRequestID:   string;
        CheckoutRequestID:   string;
        ResultCode:          number;
        ResultDesc:          string;
        CallbackMetadata?: {
          Item?: Array<{ Name: string; Value?: string | number }>;
        };
      };
    };
  };

  const callback = body?.Body?.stkCallback;
  if (!callback) {
    logger.warn({ body: req.body }, 'STK callback missing expected structure');
    return;
  }

  // Extract metadata items (only present on success)
  const items = callback.CallbackMetadata?.Item ?? [];
  const getMeta = (name: string): string | number | undefined =>
    items.find((i) => i.Name === name)?.Value;

  const result: StkCallbackResult = {
    merchantRequestId:   callback.MerchantRequestID,
    checkoutRequestId:   callback.CheckoutRequestID,
    resultCode:          callback.ResultCode,
    resultDesc:          callback.ResultDesc,
    amount:              getMeta('Amount') as number | undefined,
    mpesaReceiptNumber:  getMeta('MpesaReceiptNumber') as string | undefined,
    phoneNumber:         getMeta('PhoneNumber') as string | undefined,
    transactionDate:     getMeta('TransactionDate') as string | undefined,
  };

  // Fire-and-forget with error boundary
  setImmediate(() => {
    handleStkCallback(result).catch((err: unknown) => {
      logger.error({ err, checkoutRequestId: callback.CheckoutRequestID }, 'Async STK callback processing error');
    });
  });
};

// ── C2B Validation ────────────────────────────────────────────

/**
 * POST /api/webhooks/daraja/c2b-validation
 *
 * Safaricom calls this BEFORE confirming a C2B payment.
 * We must respond with ResultCode 0 (Accept) or 1 (Reject) within 8 s.
 * We always accept – rejection would block the customer's payment.
 */
export const c2bValidation = async (req: Request, res: Response): Promise<void> => {
  const notification = req.body as Partial<C2BPaymentNotification>;

  logger.info(
    { billRefNumber: notification.billRefNumber, transAmount: notification.transAmount },
    'C2B validation request received',
  );

  const decision = await validateC2BPayment(notification);

  res.status(200).json({
    ResultCode:    decision === 'Accepted' ? 0 : 1,
    ResultDesc:    decision,
  });
};

// ── C2B Confirmation ──────────────────────────────────────────

/**
 * POST /api/webhooks/daraja/c2b-confirmation
 *
 * Safaricom sends this when a C2B payment is finalised and irrevocable.
 * This is the primary trigger for settlement reconciliation.
 *
 * Respond immediately (< 2 s), reconcile asynchronously.
 */
export const c2bConfirmation = async (req: Request, res: Response): Promise<void> => {
  // Acknowledge immediately
  res.status(200).json({ ResultCode: 0, ResultDesc: 'Accepted' });

  const notification = req.body as C2BPaymentNotification;

  logger.info(
    {
      transId:     notification.transId,
      amount:      notification.transAmount,
      billRef:     notification.billRefNumber,
      msisdn:      notification.msisdn,
    },
    'C2B confirmation received',
  );

  setImmediate(() => {
    handleC2BConfirmation(notification).catch((err: unknown) => {
      logger.error({ err, transId: notification.transId }, 'Async C2B confirmation processing error');
    });
  });
};

// ── B2C Result ────────────────────────────────────────────────

/**
 * POST /api/webhooks/daraja/b2c-result
 *
 * Safaricom sends this after a B2C (Business-to-Customer) payout completes.
 * Used for direct wholesaler payouts in future phases.
 */
export const b2cResult = async (req: Request, res: Response): Promise<void> => {
  res.status(200).json({ ResultCode: 0, ResultDesc: 'Accepted' });

  const result = req.body as { Result: B2CResult };

  logger.info(
    { transactionId: result?.Result?.transactionId, resultCode: result?.Result?.resultCode },
    'B2C result received',
  );

  if (!result?.Result) {
    logger.warn({ body: req.body }, 'B2C result missing expected structure');
    return;
  }

  setImmediate(() => {
    handleB2CResult(result.Result).catch((err: unknown) => {
      logger.error({ err }, 'Async B2C result processing error');
    });
  });
};

// ── B2C Timeout ───────────────────────────────────────────────

/**
 * POST /api/webhooks/daraja/b2c-timeout
 *
 * Safaricom sends this when a B2C request times out.
 * Log and acknowledge – manual reconciliation may be needed.
 */
export const b2cTimeout = async (req: Request, res: Response): Promise<void> => {
  logger.warn({ body: req.body }, 'B2C payout timeout received – manual reconciliation may be required');

  res.status(200).json({ ResultCode: 0, ResultDesc: 'Accepted' });
};
