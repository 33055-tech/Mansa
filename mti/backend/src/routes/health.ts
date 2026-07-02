/**
 * MTI – Health Check Route
 *
 * Used by:
 * – Docker HEALTHCHECK
 * – Kubernetes readiness/liveness probes
 * – Blue-Green deployment verification
 *
 * GET /api/health        – Basic liveness check
 * GET /api/health/ready  – Deep readiness check (DB + Redis)
 */

import { Router, Request, Response } from 'express';
import { prisma } from '../database/prisma/client';
import { redisClient } from '../config/redis';
import { logger } from '../config/logger';

export const healthRouter = Router();

// ── Liveness probe – is the process alive? ────────────────────
healthRouter.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    status: 'alive',
    service: 'mti-backend',
    timestamp: new Date().toISOString(),
  });
});

// ── Readiness probe – are all dependencies ready? ─────────────
healthRouter.get('/ready', async (_req: Request, res: Response) => {
  const checks: Record<string, 'ok' | 'error'> = {};
  let allHealthy = true;

  // PostgreSQL
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks['postgresql'] = 'ok';
  } catch (err) {
    logger.error({ err }, 'Health check: PostgreSQL not ready');
    checks['postgresql'] = 'error';
    allHealthy = false;
  }

  // Redis
  try {
    await redisClient.ping();
    checks['redis'] = 'ok';
  } catch (err) {
    logger.error({ err }, 'Health check: Redis not ready');
    checks['redis'] = 'error';
    allHealthy = false;
  }

  const statusCode = allHealthy ? 200 : 503;

  res.status(statusCode).json({
    success: allHealthy,
    status: allHealthy ? 'ready' : 'degraded',
    service: 'mti-backend',
    checks,
    timestamp: new Date().toISOString(),
  });
});
