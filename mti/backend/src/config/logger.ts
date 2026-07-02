/**
 * MTI – Structured Logger (Pino)
 *
 * Outputs JSON in production (machine-readable for ELK/Datadog).
 * Outputs pretty-printed logs in development.
 */

import pino from 'pino';

const isDevelopment = process.env.NODE_ENV === 'development';

export const logger = pino({
  level: isDevelopment ? 'debug' : 'info',

  // Always output JSON-structured logs – even in development
  // Switch to pretty transport only for local readability
  transport: isDevelopment
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      }
    : undefined,

  // Base fields included in every log entry
  base: {
    service: 'mti-backend',
    version: process.env.npm_package_version ?? '1.0.0',
  },

  // Redact sensitive fields – never log secrets or PII
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'body.password',
      'body.pin',
      'body.otp',
      'body.token',
      'body.refreshToken',
      '*.password',
      '*.secret',
      '*.privateKey',
    ],
    censor: '[REDACTED]',
  },

  // Serialisers for request/response objects
  serializers: {
    err: pino.stdSerializers.err,
    req: (req) => ({
      method: req.method,
      url: req.url,
      ip: req.remoteAddress,
      // Never log full headers – may contain auth tokens
    }),
    res: (res) => ({
      statusCode: res.statusCode,
    }),
  },
});

/**
 * Helper – log a critical alert.
 * In Phase 10 this will also trigger a Slack webhook.
 */
export const logCritical = (context: string, error: unknown): void => {
  logger.error(
    {
      alert: true,
      context,
      err: error instanceof Error ? error : new Error(String(error)),
    },
    `CRITICAL: ${context}`,
  );
};
