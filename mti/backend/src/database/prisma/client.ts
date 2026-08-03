/**
 * MTI – Prisma Client Singleton
 *
 * Using a singleton prevents connection pool exhaustion
 * during hot-reload in development.
 */

import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { logger } from '../../config/logger';

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

const prismaClientSingleton = (): PrismaClient => {
  const connectionString = process.env.DATABASE_URL ?? 'postgresql://mti_user:Postgres1234@localhost:5432/mti_db?schema=public';
  const adapter = new PrismaPg({ connectionString });

  return new PrismaClient({
    adapter,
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
