/**
 * MTI – Shared Type Definitions
 *
 * These types are used across both backend and frontend.
 * Terminology is strictly enforced here.
 */

// ── User Roles ─────────────────────────────────────────────────
export type UserRole = 'RETAILER' | 'WHOLESALER' | 'SUPER_ADMIN';

// ── Trade Credit Status ────────────────────────────────────────
export type TradeCreditStatus =
  | 'PENDING'       // Waiting for wholesaler approval
  | 'ACTIVE'        // Approved and disbursed
  | 'SETTLED'       // Fully settled by retailer
  | 'OVERDUE'       // Past due date (>18 days triggers soft-lock)
  | 'SOFT_LOCKED'   // Retailer has been soft-locked
  | 'DECLINED'      // Wholesaler declined the request
  | 'CANCELLED';    // Cancelled before disbursement

// ── MTI Score Thresholds ───────────────────────────────────────
export const MTI_SCORE_THRESHOLDS = {
  BASE: 50,
  ON_TIME_BONUS: 5,
  LATE_PENALTY: 10,
  OVERDUE_DAYS: 18,
  MIN: 0,
  MAX: 100,
} as const;

// ── Trade Credit Capacity (by MTI Score) ──────────────────────
export const CAPACITY_BY_SCORE = [
  { minScore: 0,  maxScore: 40,  maxActiveCredits: 1  },
  { minScore: 41, maxScore: 70,  maxActiveCredits: 3  },
  { minScore: 71, maxScore: 90,  maxActiveCredits: 6  },
  { minScore: 91, maxScore: 100, maxActiveCredits: 10 },
] as const;

// ── Facilitation Fee Tiers ─────────────────────────────────────
export const FACILITATION_FEE_TIERS = [
  { maxAmount: 10_000,    fee: 59  },
  { maxAmount: 50_000,    fee: 150 },
  { maxAmount: Infinity,  fee: 500 },
] as const;

// ── Interest Distribution Split ────────────────────────────────
export const INTEREST_SPLIT = {
  WHOLESALER_PERCENTAGE: 70,  // Wholesaler receives 70% of interest
  PLATFORM_PERCENTAGE: 30,    // Platform receives 30% of interest
} as const;

// ── Settlement Result ──────────────────────────────────────────
export interface SettlementBreakdown {
  principal: number;
  interestTotal: number;
  wholesalerShare: number;   // Principal + 70% of interest
  platformShare: number;     // Facilitation fee + 30% of interest
  facilitationFee: number;
}

// ── Kenya Counties ─────────────────────────────────────────────
export const KENYA_COUNTIES = [
  'Mombasa', 'Kwale', 'Kilifi', 'Tana River', 'Lamu', 'Taita-Taveta',
  'Garissa', 'Wajir', 'Mandera', 'Marsabit', 'Isiolo', 'Meru',
  'Tharaka-Nithi', 'Embu', 'Kitui', 'Machakos', 'Makueni', 'Nyandarua',
  'Nyeri', 'Kirinyaga', 'Murang\'a', 'Kiambu', 'Turkana', 'West Pokot',
  'Samburu', 'Trans Nzoia', 'Uasin Gishu', 'Elgeyo-Marakwet', 'Nandi',
  'Baringo', 'Laikipia', 'Nakuru', 'Narok', 'Kajiado', 'Kericho',
  'Bomet', 'Kakamega', 'Vihiga', 'Bungoma', 'Busia', 'Siaya',
  'Kisumu', 'Homa Bay', 'Migori', 'Kisii', 'Nyamira', 'Nairobi',
] as const;

export type KenyaCounty = (typeof KENYA_COUNTIES)[number];

// ── API Response Envelope ──────────────────────────────────────
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  code?: string;
  pagination?: PaginationMeta;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

// ── Currency ───────────────────────────────────────────────────
export const CURRENCY = 'KES' as const;
export type Currency = typeof CURRENCY;
