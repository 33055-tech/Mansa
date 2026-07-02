"use strict";
/**
 * MTI – Shared Type Definitions
 *
 * These types are used across both backend and frontend.
 * Terminology is strictly enforced here.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CURRENCY = exports.KENYA_COUNTIES = exports.INTEREST_SPLIT = exports.FACILITATION_FEE_TIERS = exports.CAPACITY_BY_SCORE = exports.MTI_SCORE_THRESHOLDS = void 0;
// ── MTI Score Thresholds ───────────────────────────────────────
exports.MTI_SCORE_THRESHOLDS = {
    BASE: 50,
    ON_TIME_BONUS: 5,
    LATE_PENALTY: 10,
    OVERDUE_DAYS: 18,
    MIN: 0,
    MAX: 100,
};
// ── Trade Credit Capacity (by MTI Score) ──────────────────────
exports.CAPACITY_BY_SCORE = [
    { minScore: 0, maxScore: 40, maxActiveCredits: 1 },
    { minScore: 41, maxScore: 70, maxActiveCredits: 3 },
    { minScore: 71, maxScore: 90, maxActiveCredits: 6 },
    { minScore: 91, maxScore: 100, maxActiveCredits: 10 },
];
// ── Facilitation Fee Tiers ─────────────────────────────────────
exports.FACILITATION_FEE_TIERS = [
    { maxAmount: 10_000, fee: 59 },
    { maxAmount: 50_000, fee: 150 },
    { maxAmount: Infinity, fee: 500 },
];
// ── Interest Distribution Split ────────────────────────────────
exports.INTEREST_SPLIT = {
    WHOLESALER_PERCENTAGE: 70, // Wholesaler receives 70% of interest
    PLATFORM_PERCENTAGE: 30, // Platform receives 30% of interest
};
// ── Kenya Counties ─────────────────────────────────────────────
exports.KENYA_COUNTIES = [
    'Mombasa', 'Kwale', 'Kilifi', 'Tana River', 'Lamu', 'Taita-Taveta',
    'Garissa', 'Wajir', 'Mandera', 'Marsabit', 'Isiolo', 'Meru',
    'Tharaka-Nithi', 'Embu', 'Kitui', 'Machakos', 'Makueni', 'Nyandarua',
    'Nyeri', 'Kirinyaga', 'Murang\'a', 'Kiambu', 'Turkana', 'West Pokot',
    'Samburu', 'Trans Nzoia', 'Uasin Gishu', 'Elgeyo-Marakwet', 'Nandi',
    'Baringo', 'Laikipia', 'Nakuru', 'Narok', 'Kajiado', 'Kericho',
    'Bomet', 'Kakamega', 'Vihiga', 'Bungoma', 'Busia', 'Siaya',
    'Kisumu', 'Homa Bay', 'Migori', 'Kisii', 'Nyamira', 'Nairobi',
];
// ── Currency ───────────────────────────────────────────────────
exports.CURRENCY = 'KES';
//# sourceMappingURL=index.js.map