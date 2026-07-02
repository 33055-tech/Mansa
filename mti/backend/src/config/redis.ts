/**
 * MTI – Redis Client
 *
 * Two logical databases:
 *   DB 0 – General cache (MTI scores, wallet balances, geo results)
 *   DB 1 – Token blacklist (revoked JWTs on logout)
 */

import Redis from 'ioredis';
import { env } from './env';
import { logger } from './logger';

const createRedisClient = (db: number, name: string): Redis => {
  const client = new Redis({
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD,
    db,
    tls: env.NODE_ENV === 'production' ? {} : undefined,
    retryStrategy: (times) => {
      // Exponential back-off capped at 30 s
      const delay = Math.min(times * 500, 30_000);
      logger.warn({ times, delay, name }, 'Redis reconnecting');
      return delay;
    },
    maxRetriesPerRequest: env.NODE_ENV === 'test' ? 1 : 3,
    enableReadyCheck: env.NODE_ENV === 'test' ? false : true,
    lazyConnect: env.NODE_ENV === 'test',
    connectTimeout: env.NODE_ENV === 'test' ? 1000 : undefined,
  });

  client.on('connect', () => logger.info({ name }, 'Redis connected'));
  client.on('ready', () => logger.info({ name }, 'Redis ready'));
  client.on('error', (err) => logger.error({ err, name }, 'Redis error'));
  client.on('close', () => logger.warn({ name }, 'Redis connection closed'));
  client.on('reconnecting', () => logger.warn({ name }, 'Redis reconnecting'));

  return client;
};

/** General-purpose cache client (DB 0) */
export const redisClient = createRedisClient(env.REDIS_DB_CACHE, 'cache');

/** Token blacklist client (DB 1) */
export const redisSessionClient = createRedisClient(env.REDIS_DB_SESSIONS, 'sessions');

// ── Cache helpers ─────────────────────────────────────────────

/**
 * Set a key with an optional TTL (seconds).
 * All values are JSON-serialised for consistency.
 */
export const cacheSet = async <T>(
  key: string,
  value: T,
  ttlSeconds?: number,
): Promise<void> => {
  const serialised = JSON.stringify(value);
  if (ttlSeconds) {
    await redisClient.setex(key, ttlSeconds, serialised);
  } else {
    await redisClient.set(key, serialised);
  }
};

/** Get a cached value, returning null if not found or expired. */
export const cacheGet = async <T>(key: string): Promise<T | null> => {
  const raw = await redisClient.get(key);
  if (!raw) return null;
  return JSON.parse(raw) as T;
};

/** Invalidate a single cache key. */
export const cacheDel = async (key: string): Promise<void> => {
  await redisClient.del(key);
};

/** Invalidate all keys matching a pattern (e.g., "wallet:*"). */
export const cacheDelPattern = async (pattern: string): Promise<void> => {
  const keys = await redisClient.keys(pattern);
  if (keys.length > 0) {
    await redisClient.del(...keys);
  }
};

// ── TTL Constants ─────────────────────────────────────────────
export const CACHE_TTL = {
  MTI_SCORE: 300,        // 5 minutes
  WALLET_BALANCE: 60,    // 1 minute
  GEO_RESULTS: 120,      // 2 minutes
  COUNTY_LIST: 3600,     // 1 hour (rarely changes)
} as const;
