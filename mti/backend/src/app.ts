/**
 * MTI – Merchant Trust-Link
 * Main Express Application
 *
 * Initialises all middleware, routes, and services.
 * This file exports the app for testing; server.ts starts the HTTP listener.
 */

import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';

import { env } from './config/env';
import { logger } from './config/logger';
import { rateLimiter } from './middleware/rateLimiter';
import { errorHandler } from './middleware/errorHandler';
import { notFoundHandler } from './middleware/notFoundHandler';
import { sanitiseInputs } from './middleware/sanitiseInputs';

// ── Route imports ────────────────────────────────────────────
import { healthRouter } from './routes/health';
import { authRouter } from './routes/auth.routes';
import { walletRouter } from './routes/wallet.routes';
import { webhookRouter } from './routes/webhook.routes';
import { darajaRouter } from './routes/daraja.routes';
import { tradeCreditRouter } from './routes/tradeCredit.routes';
import { discoveryRouter } from './routes/discovery.routes';
import { adminRouter } from './routes/admin.routes';

const app: Application = express();

// ── Security Headers ─────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
      },
    },
    frameguard: {
      action: 'deny',
    },
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
  }),
);

// ── CORS – allow GitHub.dev preview origins and configured deployment origins ──────────────────────────
const allowedOrigins = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
const githubDevOriginPattern = /^https?:\/\/([a-z0-9-]+\.)*app\.github\.dev$/i;
const localhostOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
  'http://0.0.0.0:3000',
  'http://0.0.0.0:3001',
];

const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);

    const isAllowed =
      allowedOrigins.includes(origin) ||
      localhostOrigins.includes(origin) ||
      githubDevOriginPattern.test(origin) ||
      (env.NODE_ENV === 'development' && origin.endsWith('.app.github.dev'));

    if (isAllowed) return callback(null, true);

    callback(new Error(`CORS: Origin '${origin}' is not allowed.`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 200,
};

app.options('*', cors(corsOptions));
app.use(cors(corsOptions));

// ── Compression ─────────────────────────────────────────────────
app.use(compression());

// ── JSON BigInt serialization support ──────────────────────────────
app.use((_req, res, next) => {
  const originalJson = res.json.bind(res);
  (res as any).json = (body?: any) => {
    const safeBody = JSON.parse(
      JSON.stringify(body, (_key, value) =>
        typeof value === 'bigint' ? value.toString() : value,
      ),
    );
    return originalJson(safeBody);
  };
  next();
});

// ── Structured HTTP Request Logging ─────────────────────────
app.use(
  pinoHttp({
    logger,
    customLogLevel: (_req, res) => {
      if (res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
  }),
);

// ── Body Parsers ─────────────────────────────────────────────
app.use(express.json({ limit: '10kb' })); // Limit payload size to prevent DoS
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// ── Cookie Parser ────────────────────────────────────────────
app.use(cookieParser(env.COOKIE_SECRET));

// ── Global Input Sanitisation (XSS prevention) ───────────────
app.use(sanitiseInputs);

// ── Rate Limiting ────────────────────────────────────────────
app.use('/api/', rateLimiter);

// ── Trust Proxy (for accurate IP behind Nginx/load balancer) ──
app.set('trust proxy', 1);

// ── Routes ───────────────────────────────────────────────────
app.use('/api/health', healthRouter);
app.use('/api/auth', authRouter);

// Phase 4+ routes will be mounted here:
app.use('/api/wallets', walletRouter);
app.use('/api/trade-credits', tradeCreditRouter);
// app.use('/api/settlements',   settlementRouter);
// app.use('/api/users',         userRouter);
app.use('/api/discovery', discoveryRouter);
app.use('/api/webhooks', webhookRouter);
app.use('/api/daraja', darajaRouter);
app.use('/admin-portal', adminRouter);

// ── 404 Handler ──────────────────────────────────────────────
app.use(notFoundHandler);

// ── Global Error Handler (must be last) ─────────────────────
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  errorHandler(err, req, res, next);
});

export default app;
