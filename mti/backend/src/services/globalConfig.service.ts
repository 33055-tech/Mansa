/**
 * MTI – Global Config Service
 *
 * Manages platform-wide configuration stored in the `global_config` table.
 * All changes are:
 *   1. Persisted to PostgreSQL
 *   2. Cached in Redis (invalidated on update)
 *   3. Broadcast via Socket.io to all active admin dashboards
 *   4. Written to audit_logs
 *
 * Config values are stored as JSON strings – this service handles
 * serialisation/deserialisation transparently.
 */

import { prisma } from '../database/prisma/client';
import { cacheGet, cacheSet, cacheDel } from '../config/redis';
import { broadcastConfigChange } from '../config/socket';
import { writeAuditLog } from './audit.service';
import { AuditAction } from '@prisma/client';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { logger } from '../config/logger';

// ── Types ─────────────────────────────────────────────────────

export interface ConfigEntry {
  key:         string;
  value:       unknown;    // Always parsed from JSON
  description: string;
  updatedById?: string | null;
  updatedAt:   Date;
}

export interface ConfigUpdateInput {
  key:         string;
  value:       unknown;
  updatedById: string;
}

// ── Cache helpers ─────────────────────────────────────────────

const CONFIG_CACHE_TTL  = 300;  // 5 minutes
const CONFIG_LIST_TTL   = 60;   // 1 minute for the full list
const configKey  = (k: string) => `config:${k}`;
const CONFIG_LIST_KEY   = 'config:all';

// ── Read Operations ───────────────────────────────────────────

/**
 * Get a single config value by key.
 * Returns the parsed value, or null if the key doesn't exist.
 */
export const getConfig = async <T = unknown>(key: string): Promise<T | null> => {
  // 1. Check Redis
  const cached = await cacheGet<T>(configKey(key));
  if (cached !== null) return cached;

  // 2. DB lookup
  const entry = await prisma.globalConfig.findUnique({ where: { key } });
  if (!entry) return null;

  const parsed = JSON.parse(entry.value) as T;
  await cacheSet(configKey(key), parsed, CONFIG_CACHE_TTL);
  return parsed;
};

/**
 * Get all config entries (for the admin portal settings page).
 */
export const getAllConfig = async (): Promise<ConfigEntry[]> => {
  // Try cache first
  const cached = await cacheGet<ConfigEntry[]>(CONFIG_LIST_KEY);
  if (cached) return cached;

  const rows = await prisma.globalConfig.findMany({
    orderBy: { key: 'asc' },
  });

  const entries: ConfigEntry[] = rows.map((r) => ({
    key:         r.key,
    value:       JSON.parse(r.value),
    description: r.description,
    updatedById: r.updatedById,
    updatedAt:   r.updatedAt,
  }));

  await cacheSet(CONFIG_LIST_KEY, entries, CONFIG_LIST_TTL);
  return entries;
};

/**
 * Get multiple config values at once (batched for dashboard load).
 */
export const getConfigBatch = async (keys: string[]): Promise<Record<string, unknown>> => {
  const result: Record<string, unknown> = {};
  await Promise.all(
    keys.map(async (key) => {
      result[key] = await getConfig(key);
    }),
  );
  return result;
};

// ── Write Operations ──────────────────────────────────────────

/**
 * Create or update a config entry.
 * Broadcasts the change to all admin dashboards in real time.
 */
export const setConfig = async (input: ConfigUpdateInput): Promise<ConfigEntry> => {
  const { key, value, updatedById } = input;

  // Fetch old value for audit trail
  const existing = await prisma.globalConfig.findUnique({ where: { key } });
  const oldValue = existing?.value ?? 'null';
  const newValue = JSON.stringify(value);

  const updated = await prisma.globalConfig.upsert({
    where: { key },
    update: {
      value:       newValue,
      updatedById,
    },
    create: {
      key,
      value:       newValue,
      description: `Config key: ${key}`,
      updatedById,
    },
  });

  // Invalidate cache
  await Promise.all([
    cacheDel(configKey(key)),
    cacheDel(CONFIG_LIST_KEY),
  ]);

  // Audit log
  await writeAuditLog({
    actorId:      updatedById,
    action:       AuditAction.GLOBAL_CONFIG_UPDATED,
    resourceType: 'GlobalConfig',
    resourceId:   key,
    metadata: {
      key,
      before: oldValue,
      after:  newValue,
    },
  });

  // Real-time broadcast to all admin dashboards
  broadcastConfigChange({
    key,
    oldValue,
    newValue,
    changedById: updatedById,
    changedAt:   updated.updatedAt,
  });

  logger.info({ key, updatedById }, 'Global config updated');

  return {
    key:         updated.key,
    value:       JSON.parse(updated.value),
    description: updated.description,
    updatedById: updated.updatedById,
    updatedAt:   updated.updatedAt,
  };
};

/**
 * Bulk update multiple config keys in one transaction.
 */
export const setConfigBatch = async (
  updates: Array<{ key: string; value: unknown }>,
  updatedById: string,
): Promise<ConfigEntry[]> => {
  const results: ConfigEntry[] = [];

  await prisma.$transaction(async (tx) => {
    for (const { key, value } of updates) {
      const existing = await tx.globalConfig.findUnique({ where: { key } });
      const newValue = JSON.stringify(value);
      const updated  = await tx.globalConfig.upsert({
        where:  { key },
        update: { value: newValue, updatedById },
        create: { key, value: newValue, description: `Config key: ${key}`, updatedById },
      });
      results.push({
        key:         updated.key,
        value:       JSON.parse(updated.value),
        description: updated.description,
        updatedById: updated.updatedById,
        updatedAt:   updated.updatedAt,
      });
    }
  });

  // Bust all config cache
  await cacheDel(CONFIG_LIST_KEY);
  for (const { key } of updates) {
    await cacheDel(configKey(key));
  }

  // Single audit entry for batch
  await writeAuditLog({
    actorId:      updatedById,
    action:       AuditAction.GLOBAL_CONFIG_UPDATED,
    resourceType: 'GlobalConfig',
    metadata:     { keys: updates.map((u) => u.key), count: updates.length },
  });

  return results;
};

// ── Well-Known Config Getters ─────────────────────────────────
// Typed accessors for the platform's core config values.

/** Facilitation fee tiers (may be updated by admin). */
export const getFeeConfig = async (): Promise<{
  tier1: { maxAmount: number; feePaisa: number };
  tier2: { maxAmount: number; feePaisa: number };
  tier3: { maxAmount: null;   feePaisa: number };
}> => {
  const [t1, t2, t3] = await Promise.all([
    getConfig<{ maxAmount: number; feePaisa: number }>('FACILITATION_FEE_T1'),
    getConfig<{ maxAmount: number; feePaisa: number }>('FACILITATION_FEE_T2'),
    getConfig<{ maxAmount: null;   feePaisa: number }>('FACILITATION_FEE_T3'),
  ]);

  if (!t1 || !t2 || !t3) {
    throw new AppError('Fee configuration is missing. Contact support.', 500, ErrorCodes.INTERNAL_ERROR);
  }

  return { tier1: t1, tier2: t2, tier3: t3 };
};

/** Overdue threshold in days (default 18). */
export const getOverdueDays = async (): Promise<number> => {
  const val = await getConfig<string>('OVERDUE_THRESHOLD_DAYS');
  return val ? parseInt(val, 10) : 18;
};

/** MTI score deltas. */
export const getScoreConfig = async (): Promise<{
  base:        number;
  onTimeBonus: number;
  latePenalty: number;
}> => {
  const [base, bonus, penalty] = await Promise.all([
    getConfig<string>('MTI_SCORE_BASE'),
    getConfig<string>('MTI_SCORE_ON_TIME_BONUS'),
    getConfig<string>('MTI_SCORE_LATE_PENALTY'),
  ]);
  return {
    base:        parseInt(base ?? '50', 10),
    onTimeBonus: parseInt(bonus  ?? '5',  10),
    latePenalty: parseInt(penalty ?? '10', 10),
  };
};
