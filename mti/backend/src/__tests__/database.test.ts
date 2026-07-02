/**
 * MTI – Phase 2 Tests: Database Utilities
 *
 * Tests for:
 * – Currency conversion (KES ↔ paisa)
 * – Sharding key computation
 * – Idempotency key generation
 * – Reconciliation helpers
 */

import {
  kesToPaisa,
  paisaToKes,
  formatKes,
  computeShardKey,
  generateIdempotencyKey,
} from '../database/dbUtils';

// ── Currency Helpers ──────────────────────────────────────────

describe('Currency: kesToPaisa', () => {
  it('converts whole KES amounts correctly', () => {
    expect(kesToPaisa(59)).toBe(BigInt(5900));
    expect(kesToPaisa(150)).toBe(BigInt(15000));
    expect(kesToPaisa(500)).toBe(BigInt(50000));
    expect(kesToPaisa(10000)).toBe(BigInt(1000000));
  });

  it('handles decimal KES amounts without float drift', () => {
    expect(kesToPaisa(99.99)).toBe(BigInt(9999));
    expect(kesToPaisa(1.50)).toBe(BigInt(150));
    expect(kesToPaisa(0.01)).toBe(BigInt(1));
  });

  it('returns 0 for 0', () => {
    expect(kesToPaisa(0)).toBe(BigInt(0));
  });
});

describe('Currency: paisaToKes', () => {
  it('converts paisa back to KES', () => {
    expect(paisaToKes(BigInt(5900))).toBe(59);
    expect(paisaToKes(BigInt(15000))).toBe(150);
    expect(paisaToKes(BigInt(50000))).toBe(500);
  });

  it('handles 0', () => {
    expect(paisaToKes(BigInt(0))).toBe(0);
  });
});

describe('Currency: formatKes', () => {
  it('formats with thousands separator', () => {
    expect(formatKes(BigInt(1000000))).toBe('KES 10,000.00');
    expect(formatKes(BigInt(5000000))).toBe('KES 50,000.00');
  });

  it('formats small amounts', () => {
    expect(formatKes(BigInt(5900))).toBe('KES 59.00');
    expect(formatKes(BigInt(100))).toBe('KES 1.00');
  });

  it('includes KES prefix', () => {
    expect(formatKes(BigInt(0))).toMatch(/^KES /);
  });
});

// ── Sharding ──────────────────────────────────────────────────

describe('computeShardKey', () => {
  it('returns shard in valid range (0–46)', () => {
    const { shardId } = computeShardKey('some-uuid', 'Nairobi');
    expect(shardId).toBeGreaterThanOrEqual(0);
    expect(shardId).toBeLessThan(47);
  });

  it('is deterministic for same inputs', () => {
    const a = computeShardKey('uuid-1', 'Mombasa');
    const b = computeShardKey('uuid-1', 'Mombasa');
    expect(a.shardId).toBe(b.shardId);
    expect(a.shardLabel).toBe(b.shardLabel);
  });

  it('uses county-based label when county provided', () => {
    const { shardLabel } = computeShardKey('uuid-1', 'Nairobi');
    expect(shardLabel).toMatch(/^county:/);
  });

  it('uses hash-based label when no county', () => {
    const { shardLabel } = computeShardKey('uuid-1');
    expect(shardLabel).toMatch(/^hash:/);
  });

  it('produces different shards for different counties (usually)', () => {
    const nairobi = computeShardKey('uuid', 'Nairobi');
    const mombasa = computeShardKey('uuid', 'Mombasa');
    // They COULD collide (it's a hash), but very unlikely for different inputs
    // This is a statistical test, not a guarantee
    expect(nairobi.shardLabel).not.toBe(mombasa.shardLabel);
  });
});

// ── Idempotency Keys ──────────────────────────────────────────

describe('generateIdempotencyKey', () => {
  const baseParams = {
    category: 'SETTLEMENT_PRINCIPAL',
    tradeCreditId: 'tc-uuid-123',
    settlementId: 'settlement-uuid-456',
    walletId: 'wallet-uuid-789',
    mpesaReceiptNumber: 'QKL123ABC',
  };

  it('returns a 64-char hex string', () => {
    const key = generateIdempotencyKey(baseParams);
    expect(key).toHaveLength(64);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
  });

  it('is deterministic for same inputs', () => {
    const key1 = generateIdempotencyKey(baseParams);
    const key2 = generateIdempotencyKey(baseParams);
    expect(key1).toBe(key2);
  });

  it('differs for different categories', () => {
    const key1 = generateIdempotencyKey({ ...baseParams, category: 'INTEREST' });
    const key2 = generateIdempotencyKey({ ...baseParams, category: 'FACILITATION_FEE' });
    expect(key1).not.toBe(key2);
  });

  it('differs for different M-PESA receipts', () => {
    const key1 = generateIdempotencyKey({ ...baseParams, mpesaReceiptNumber: 'RECEIPT_A' });
    const key2 = generateIdempotencyKey({ ...baseParams, mpesaReceiptNumber: 'RECEIPT_B' });
    expect(key1).not.toBe(key2);
  });

  it('handles missing optional fields', () => {
    const key = generateIdempotencyKey({
      category: 'WALLET_TRANSFER',
      walletId: 'wallet-uuid',
      mpesaReceiptNumber: 'MPESA001',
    });
    expect(key).toHaveLength(64);
  });
});

// ── Business Rules: Facilitation Fee Tiers ────────────────────
// These mirror the global_config seeded values and shared constants.

describe('Facilitation Fee Tiers', () => {
  const getFacilitationFee = (goodsValueKes: number): number => {
    if (goodsValueKes <= 10_000) return 59;
    if (goodsValueKes <= 50_000) return 150;
    return 500;
  };

  it('charges KES 59 for goods ≤ KES 10,000', () => {
    expect(getFacilitationFee(5_000)).toBe(59);
    expect(getFacilitationFee(10_000)).toBe(59);
    expect(getFacilitationFee(1)).toBe(59);
  });

  it('charges KES 150 for goods KES 10,001–50,000', () => {
    expect(getFacilitationFee(10_001)).toBe(150);
    expect(getFacilitationFee(30_000)).toBe(150);
    expect(getFacilitationFee(50_000)).toBe(150);
  });

  it('charges KES 500 for goods > KES 50,000', () => {
    expect(getFacilitationFee(50_001)).toBe(500);
    expect(getFacilitationFee(100_000)).toBe(500);
    expect(getFacilitationFee(1_000_000)).toBe(500);
  });
});

// ── Business Rules: MTI Capacity ─────────────────────────────

describe('MTI Score Capacity Rules', () => {
  const getMaxActiveCredits = (score: number): number => {
    if (score <= 40) return 1;
    if (score <= 70) return 3;
    if (score <= 90) return 6;
    return 10;
  };

  it('allows max 1 credit for score 0–40', () => {
    expect(getMaxActiveCredits(0)).toBe(1);
    expect(getMaxActiveCredits(20)).toBe(1);
    expect(getMaxActiveCredits(40)).toBe(1);
  });

  it('allows max 3 credits for score 41–70', () => {
    expect(getMaxActiveCredits(41)).toBe(3);
    expect(getMaxActiveCredits(55)).toBe(3);
    expect(getMaxActiveCredits(70)).toBe(3);
  });

  it('allows max 6 credits for score 71–90', () => {
    expect(getMaxActiveCredits(71)).toBe(6);
    expect(getMaxActiveCredits(80)).toBe(6);
    expect(getMaxActiveCredits(90)).toBe(6);
  });

  it('allows max 10 credits for score 91–100', () => {
    expect(getMaxActiveCredits(91)).toBe(10);
    expect(getMaxActiveCredits(100)).toBe(10);
  });
});

// ── Business Rules: MTI Score Adjustments ─────────────────────

describe('MTI Score Adjustment Rules', () => {
  const adjustScore = (current: number, delta: number): number =>
    Math.min(100, Math.max(0, current + delta));

  it('adds +5 for on-time settlement', () => {
    expect(adjustScore(50, 5)).toBe(55);
    expect(adjustScore(95, 5)).toBe(100); // Clamped at 100
  });

  it('subtracts 10 for late settlement (>18 days overdue)', () => {
    expect(adjustScore(50, -10)).toBe(40);
    expect(adjustScore(5, -10)).toBe(0); // Clamped at 0
  });

  it('never exceeds 100', () => {
    expect(adjustScore(98, 5)).toBe(100);
    expect(adjustScore(100, 5)).toBe(100);
  });

  it('never goes below 0', () => {
    expect(adjustScore(3, -10)).toBe(0);
    expect(adjustScore(0, -10)).toBe(0);
  });
});
