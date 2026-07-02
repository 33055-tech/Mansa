/**
 * MTI – Webhook Routes
 *
 * All inbound Daraja (M-PESA) callback endpoints.
 *
 * Security: These endpoints are public (no JWT – Safaricom can't send tokens).
 * Defence: Safaricom IP allowlist via Nginx (production) + HMAC signature where available.
 *
 * POST /api/webhooks/daraja/stk-callback
 * POST /api/webhooks/daraja/c2b-validation
 * POST /api/webhooks/daraja/c2b-confirmation
 * POST /api/webhooks/daraja/b2c-result
 * POST /api/webhooks/daraja/b2c-timeout
 */

import { Router, Request, Response, NextFunction } from 'express';
import {
  stkCallback,
  c2bValidation,
  c2bConfirmation,
  b2cResult,
  b2cTimeout,
} from '../controllers/webhook.controller';
import { logger } from '../config/logger';

export const webhookRouter = Router();

// ── Webhook request logging ───────────────────────────────────
// Log every inbound Daraja payload at info level before processing
webhookRouter.use((req: Request, _res: Response, next: NextFunction) => {
  logger.info(
    {
      webhook:   true,
      path:      req.path,
      method:    req.method,
      ip:        req.ip,
      bodyKeys:  Object.keys(req.body as object),
    },
    `Daraja webhook received: ${req.path}`,
  );
  next();
});

// ── STK Push callback ─────────────────────────────────────────
webhookRouter.post('/daraja/stk-callback', stkCallback);

// ── C2B payment lifecycle ─────────────────────────────────────
webhookRouter.post('/daraja/c2b-validation', c2bValidation);
webhookRouter.post('/daraja/c2b-confirmation', c2bConfirmation);

// ── B2C payout lifecycle ──────────────────────────────────────
webhookRouter.post('/daraja/b2c-result', b2cResult);
webhookRouter.post('/daraja/b2c-timeout', b2cTimeout);
