/**
 * MTI – Alert Service
 *
 * Sends immediate notifications on critical platform failures to:
 * 1. Slack (via incoming webhook)
 * 2. Email (via SMTP)
 *
 * Alert categories:
 * – SERVICE_DOWN       : DB / Redis / Elasticsearch unreachable
 * – PAYMENT_FAILURE    : Daraja gateway errors
 * – HIGH_ERROR_RATE    : >5% 5xx responses in 60 s window
 * – RECONCILIATION_FAIL: Wallet ledger discrepancy
 * – SECURITY_EVENT     : Multiple failed logins, token anomalies
 *
 * Never throws – a failing alert must not crash the service.
 */

import axios from 'axios';
import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../config/logger';

// ── Types ─────────────────────────────────────────────────────

export type AlertSeverity = 'warning' | 'error' | 'critical';

export type AlertCategory =
  | 'SERVICE_DOWN'
  | 'PAYMENT_FAILURE'
  | 'HIGH_ERROR_RATE'
  | 'RECONCILIATION_FAIL'
  | 'SECURITY_EVENT'
  | 'OVERDUE_CRON_FAIL'
  | 'DARAJA_TIMEOUT'
  | 'DB_SLOW_QUERY'
  | 'SYSTEM_STARTUP'
  | 'SYSTEM_SHUTDOWN';

export interface AlertPayload {
  category:  AlertCategory;
  severity:  AlertSeverity;
  title:     string;
  message:   string;
  context?:  Record<string, unknown>;
  timestamp?: Date;
}

// ── Severity → Slack colour map ───────────────────────────────

const SEVERITY_COLOUR: Record<AlertSeverity, string> = {
  warning:  '#FFA500',  // Amber
  error:    '#E01E5A',  // Red
  critical: '#7B1FA2',  // Purple
};

const SEVERITY_EMOJI: Record<AlertSeverity, string> = {
  warning:  '⚠️',
  error:    '🔴',
  critical: '🚨',
};

// ── Deduplication window ──────────────────────────────────────
// Prevent alert storms by tracking recent alerts in memory.
// In production, use Redis for cross-instance dedup.

const recentAlerts = new Map<string, number>();
const DEDUP_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

const isDuplicate = (key: string): boolean => {
  const last = recentAlerts.get(key);
  if (last && Date.now() - last < DEDUP_WINDOW_MS) return true;
  recentAlerts.set(key, Date.now());
  // Clean up old entries periodically
  if (recentAlerts.size > 500) {
    const cutoff = Date.now() - DEDUP_WINDOW_MS;
    for (const [k, t] of recentAlerts) {
      if (t < cutoff) recentAlerts.delete(k);
    }
  }
  return false;
};

// ── Slack alert ───────────────────────────────────────────────

const sendSlackAlert = async (payload: AlertPayload): Promise<void> => {
  if (!env.SLACK_WEBHOOK_URL || env.SLACK_WEBHOOK_URL.includes('test')) return;

  const ts  = (payload.timestamp ?? new Date()).toISOString();
  const env_ = env.NODE_ENV.toUpperCase();

  const slackBody = {
    username: 'MTI Alerts',
    icon_emoji: ':shield:',
    attachments: [
      {
        color:    SEVERITY_COLOUR[payload.severity],
        title:    `${SEVERITY_EMOJI[payload.severity]} [${env_}] ${payload.title}`,
        text:     payload.message,
        fields: [
          { title: 'Category', value: payload.category, short: true  },
          { title: 'Severity', value: payload.severity.toUpperCase(), short: true },
          { title: 'Timestamp', value: ts, short: false },
          ...(payload.context
            ? [{ title: 'Context', value: `\`\`\`${JSON.stringify(payload.context, null, 2)}\`\`\``, short: false }]
            : []),
        ],
        footer: `MTI Platform · ${env_}`,
        ts:     Math.floor(Date.now() / 1000),
      },
    ],
  };

  await axios.post(env.SLACK_WEBHOOK_URL, slackBody, { timeout: 5000 });
};

// ── Email alert ───────────────────────────────────────────────

const sendEmailAlert = async (payload: AlertPayload): Promise<void> => {
  if (!env.ALERT_EMAIL || env.NODE_ENV === 'test') return;

  const transporter = nodemailer.createTransport({
    host:   env.SMTP_HOST,
    port:   env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth:   { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
  });

  const subject = `[MTI ${payload.severity.toUpperCase()}] ${payload.title}`;

  const html = `
    <div style="font-family: monospace; max-width: 600px;">
      <h2 style="color: ${SEVERITY_COLOUR[payload.severity]};">
        ${SEVERITY_EMOJI[payload.severity]} ${payload.title}
      </h2>
      <p><strong>Category:</strong> ${payload.category}</p>
      <p><strong>Severity:</strong> ${payload.severity.toUpperCase()}</p>
      <p><strong>Message:</strong> ${payload.message}</p>
      <p><strong>Environment:</strong> ${env.NODE_ENV}</p>
      <p><strong>Timestamp:</strong> ${(payload.timestamp ?? new Date()).toISOString()}</p>
      ${payload.context
        ? `<pre style="background:#f4f4f4;padding:12px;border-radius:4px;">${JSON.stringify(payload.context, null, 2)}</pre>`
        : ''}
    </div>
  `;

  await transporter.sendMail({
    from:    env.EMAIL_FROM,
    to:      env.ALERT_EMAIL,
    subject,
    html,
  });
};

// ── Main alert function ───────────────────────────────────────

/**
 * Send an alert to Slack and email.
 * Never throws – alert failures are logged but never crash the app.
 */
export const sendAlert = async (payload: AlertPayload): Promise<void> => {
  const dedupKey = `${payload.category}:${payload.title}`;

  if (isDuplicate(dedupKey)) {
    logger.debug({ category: payload.category }, 'Alert suppressed (duplicate)');
    return;
  }

  // Always log the alert (captured by ELK)
  logger.error(
    {
      alert:    true,
      category: payload.category,
      severity: payload.severity,
      ...payload.context,
    },
    `ALERT [${payload.severity.toUpperCase()}] ${payload.title}: ${payload.message}`,
  );

  // Fire-and-forget both channels
  const results = await Promise.allSettled([
    sendSlackAlert(payload),
    sendEmailAlert(payload),
  ]);

  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      const channel = i === 0 ? 'Slack' : 'Email';
      logger.warn({ err: r.reason }, `Failed to send ${channel} alert`);
    }
  });
};

// ── Convenience wrappers ──────────────────────────────────────

export const alertServiceDown = (service: string, error: unknown): Promise<void> =>
  sendAlert({
    category: 'SERVICE_DOWN',
    severity: 'critical',
    title:    `${service} is unreachable`,
    message:  `MTI cannot connect to ${service}. Immediate attention required.`,
    context:  { service, error: error instanceof Error ? error.message : String(error) },
  });

export const alertPaymentFailure = (ctx: Record<string, unknown>): Promise<void> =>
  sendAlert({
    category: 'PAYMENT_FAILURE',
    severity: 'error',
    title:    'Daraja Payment Failure',
    message:  'An M-PESA transaction failed to process.',
    context:  ctx,
  });

export const alertHighErrorRate = (ctx: { errorRate: number; window: string }): Promise<void> =>
  sendAlert({
    category: 'HIGH_ERROR_RATE',
    severity: 'error',
    title:    `High error rate: ${ctx.errorRate.toFixed(1)}%`,
    message:  `More than 5% of requests are returning 5xx errors in the last ${ctx.window}.`,
    context:  ctx,
  });

export const alertReconciliationFail = (ctx: Record<string, unknown>): Promise<void> =>
  sendAlert({
    category: 'RECONCILIATION_FAIL',
    severity: 'critical',
    title:    'Wallet Reconciliation Failure',
    message:  'A wallet balance does not match its ledger entries. Manual review required.',
    context:  ctx,
  });

export const alertSecurityEvent = (ctx: Record<string, unknown>): Promise<void> =>
  sendAlert({
    category: 'SECURITY_EVENT',
    severity: 'warning',
    title:    'Security Event Detected',
    message:  'Unusual authentication pattern detected.',
    context:  ctx,
  });
