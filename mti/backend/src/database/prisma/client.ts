/**
 * MTI – Prisma Client Singleton
 *
 * Using a singleton prevents connection pool exhaustion
 * during hot-reload in development.
 */

import { PrismaClient } from '@prisma/client';
import { logger } from '../../config/logger';

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

const prismaClientSingleton = (): PrismaClient => {
  return new PrismaClient({
    log: [
      { level: 'query', emit: 'event' },
      { level: 'error', emit: 'event' },
      { level: 'warn', emit: 'event' },
    ],
  });
};

export const prisma: PrismaClient =
  globalThis.__prisma ?? prismaClientSingleton();

if (process.env.NODE_ENV !== 'production') {
  globalThis.__prisma = prisma;
}

// Log slow queries (> 500ms) as warnings
(prisma as any).$on('query', (e: any) => {
  if (e.duration > 500) {
    logger.warn(
      { query: e.query, duration: e.duration },
      'Slow Prisma query detected',
    );
  }
});

(prisma as any).$on('error', (e: any) => {
  logger.error({ message: e.message }, 'Prisma error');
});

(prisma as any).$on('warn', (e: any) => {
  logger.warn({ message: e.message }, 'Prisma warning');
});
