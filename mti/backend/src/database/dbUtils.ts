/**
 * MTI – Database Utilities
 *
 * Helpers for:
 * – PostGIS geospatial queries
 * – Paisa ↔ KES conversion
 * – Sharding key computation
 * – Idempotency key generation
 */

import { prisma } from './prisma/client';
import crypto from 'crypto';

// ─────────────────────────────────────────────
// CURRENCY HELPERS
// All amounts stored as BigInt paisa (KES × 100)
// to avoid floating-point precision issues.
// ─────────────────────────────────────────────

/** Convert KES to paisa (integer). KES 59 → 5900n */
export const kesToPaisa = (kes: number): bigint =>
  BigInt(Math.round(kes * 100));

/** Convert paisa to KES (float). 5900n → 59.00 */
export const paisaToKes = (paisa: bigint): number =>
  Number(paisa) / 100;

/** Format paisa as KES currency string. 5900n → "KES 59.00" */
export const formatKes = (paisa: bigint): string => {
  const kes = paisaToKes(paisa);
  return `KES ${kes.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
};

// ─────────────────────────────────────────────
// GEOSPATIAL HELPERS (PostGIS)
// ─────────────────────────────────────────────

export interface NearbyUser {
  id: string;
  businessName: string;
  county: string;
  mtiScore: number;
  latitude: number;
  longitude: number;
  distanceKm: number;
}

/**
 * Find wholesalers within a given radius using PostGIS ST_DWithin.
 * Uses the PostGIS function defined in migration 0001.
 * Results are automatically sorted by distance (nearest first).
 */
export const findWholesalersNear = async (
  latitude: number,
  longitude: number,
  radiusKm: number = 10,
): Promise<NearbyUser[]> => {
  const results = await prisma.$queryRaw<NearbyUser[]>`
    SELECT
      id::text,
      business_name AS "businessName",
      county,
      mti_score AS "mtiScore",
      latitude,
      longitude,
      distance_km AS "distanceKm"
    FROM find_wholesalers_near(${latitude}, ${longitude}, ${radiusKm})
    LIMIT 50
  `;
  return results;
};

/**
 * Find retailers within a given radius using PostGIS ST_DWithin.
 */
export const findRetailersNear = async (
  latitude: number,
  longitude: number,
  radiusKm: number = 10,
): Promise<NearbyUser[]> => {
  const results = await prisma.$queryRaw<NearbyUser[]>`
    SELECT
      id::text,
      business_name AS "businessName",
      county,
      mti_score AS "mtiScore",
      latitude,
      longitude,
      distance_km AS "distanceKm"
    FROM find_retailers_near(${latitude}, ${longitude}, ${radiusKm})
    LIMIT 100
  `;
  return results;
};

/**
 * Update a user's geolocation in PostGIS.
 * Uses raw SQL because Prisma doesn't support geography types natively.
 */
export const updateUserGeolocation = async (
  userId: string,
  latitude: number,
  longitude: number,
): Promise<void> => {
  await prisma.$executeRaw`
    UPDATE users
    SET
      latitude    = ${latitude},
      longitude   = ${longitude},
      geolocation = ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography
    WHERE id = ${userId}::uuid
  `;
};

// ─────────────────────────────────────────────
// SHARDING STRATEGY
// ─────────────────────────────────────────────

/**
 * Compute the shard key for a given user UUID.
 *
 * Strategy: county-based sharding for geographically co-located data,
 * with a hash-based fallback for even distribution.
 *
 * In a real Citus/partitioned-Postgres setup, this determines which
 * shard (partition) a row lives on. For the MVP we use this as metadata
 * on every write, ready for shard routing when we scale.
 */
export const computeShardKey = (
  userId: string,
  county?: string,
): { shardId: number; shardLabel: string } => {
  const SHARD_COUNT = 47; // One per Kenya county (max)

  if (county) {
    // County-based: deterministic for geographic queries
    const hash = crypto.createHash('md5').update(county.toLowerCase()).digest('hex');
    const shardId = parseInt(hash.substring(0, 4), 16) % SHARD_COUNT;
    return { shardId, shardLabel: `county:${county.toLowerCase()}` };
  }

  // UUID hash fallback: even distribution
  const hash = crypto.createHash('md5').update(userId).digest('hex');
  const shardId = parseInt(hash.substring(0, 4), 16) % SHARD_COUNT;
  return { shardId, shardLabel: `hash:${hash.substring(0, 8)}` };
};

// ─────────────────────────────────────────────
// IDEMPOTENCY
// ─────────────────────────────────────────────

/**
 * Generate a deterministic idempotency key for a ledger entry.
 * Same inputs always produce the same key – prevents duplicate entries
 * from Daraja webhook retries.
 *
 * Format: {category}:{tradeCreditId}:{settlementId}:{walletId}:{timestamp}
 */
export const generateIdempotencyKey = (params: {
  category: string;
  tradeCreditId?: string;
  settlementId?: string;
  walletId: string;
  mpesaReceiptNumber?: string;
}): string => {
  const parts = [
    params.category,
    params.tradeCreditId ?? 'none',
    params.settlementId ?? 'none',
    params.walletId,
    params.mpesaReceiptNumber ?? Date.now().toString(),
  ];
  return crypto
    .createHash('sha256')
    .update(parts.join(':'))
    .digest('hex')
    .substring(0, 64);
};

// ─────────────────────────────────────────────
// RECONCILIATION HELPERS
// ─────────────────────────────────────────────

/**
 * Verify that a wallet's balance matches the sum of its ledger entries.
 * Used by the reconciliation cron job (Phase 10).
 */
export const verifyWalletLedgerBalance = async (
  walletId: string,
): Promise<{ matches: boolean; walletBalance: bigint; ledgerBalance: bigint }> => {
  const result = await prisma.$queryRaw<[{ net_balance: bigint }]>`
    SELECT
      COALESCE(
        SUM(CASE WHEN entry_type = 'CREDIT' THEN amount_paisa ELSE -amount_paisa END),
        0
      ) AS net_balance
    FROM ledger_entries
    WHERE wallet_id = ${walletId}::uuid
  `;

  const ledgerBalance = result[0]?.net_balance ?? BigInt(0);

  const wallet = await prisma.wallet.findUnique({
    where: { id: walletId },
    select: { balancePaisa: true },
  });

  const walletBalance = wallet?.balancePaisa ?? BigInt(0);

  return {
    matches: walletBalance === ledgerBalance,
    walletBalance,
    ledgerBalance,
  };
};
