/**
 * MTI – Merchant Trust-Link
 * Server Entry Point
 *
 * Starts the HTTP server and initialises external connections
 * (PostgreSQL via Prisma, MongoDB via Mongoose, Redis, Elasticsearch).
 */

import http from 'http';
import app from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './database/prisma/client';
import { connectMongo } from './database/mongo/connection';
import { redisClient } from './config/redis';

const server = http.createServer(app);

// ── Socket.io (real-time admin dashboard) ─────────────────────
import { initSocketServer } from './config/socket';
initSocketServer(server);

// ── Cron Jobs ─────────────────────────────────────────────────
import { startAllCrons } from './jobs/cron';

/**
 * Graceful shutdown – close all connections cleanly on SIGTERM / SIGINT.
 * Ensures Blue-Green deployment health-check probes pass correctly.
 */
const gracefulShutdown = async (signal: string): Promise<void> => {
  logger.warn({ signal }, 'Shutdown signal received – beginning graceful shutdown');

  // Stop accepting new connections
  server.close(async () => {
    try {
      await prisma.$disconnect();
      logger.info('PostgreSQL disconnected');

      await redisClient.quit();
      logger.info('Redis disconnected');

      logger.info('MTI Backend shut down cleanly');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  });

  // Force exit after 30 s if graceful shutdown hangs
  setTimeout(() => {
    logger.error('Graceful shutdown timed out – forcing exit');
    process.exit(1);
  }, 30_000);
};

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));

// Catch unhandled promise rejections – log and alert
process.on('unhandledRejection', (reason: unknown) => {
  logger.error({ reason }, 'Unhandled Promise Rejection – this should never happen');
  // In production, trigger Slack alert here (Phase 10)
  process.exit(1);
});

process.on('uncaughtException', (err: Error) => {
  logger.error({ err }, 'Uncaught Exception – this should never happen');
  process.exit(1);
});

/**
 * Bootstrap – connect to all external services then start the server.
 */
const bootstrap = async (): Promise<void> => {
  try {
    // 1. PostgreSQL
    await prisma.$connect();
    logger.info('✅ PostgreSQL connected');

    // 2. MongoDB
    await connectMongo();
    logger.info('✅ MongoDB connected');

    // 3. Redis
    await redisClient.ping();
    logger.info('✅ Redis connected');

    // 4. Start cron jobs
    startAllCrons();

    // 5. Start HTTP server
    server.listen(env.APP_PORT, () => {
      logger.info(
        {
          port: env.APP_PORT,
          env: env.NODE_ENV,
          url: env.APP_BASE_URL,
        },
        '🚀 MTI Backend is running',
      );
    });
  } catch (err) {
    logger.error({ err }, 'Failed to bootstrap MTI Backend – aborting startup');
    process.exit(1);
  }
};

void bootstrap();
