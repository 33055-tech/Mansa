/**
 * MTI – Shared Type Definitions
 *
 * These types are used across both backend and frontend.
 * Terminology is strictly enforced here.
 */
export type UserRole = 'RETAILER' | 'WHOLESALER' | 'SUPER_ADMIN';
export type TradeCreditStatus = 'PENDING' | 'ACTIVE' | 'SETTLED' | 'OVERDUE' | 'SOFT_LOCKED' | 'DECLINED' | 'CANCELLED';
export declare const MTI_SCORE_THRESHOLDS: {
    readonly BASE: 50;
    readonly ON_TIME_BONUS: 5;
    readonly LATE_PENALTY: 10;
    readonly OVERDUE_DAYS: 18;
    readonly MIN: 0;
    readonly MAX: 100;
};
export declare const CAPACITY_BY_SCORE: readonly [{
    readonly minScore: 0;
    readonly maxScore: 40;
    readonly maxActiveCredits: 1;
}, {
    readonly minScore: 41;
    readonly maxScore: 70;
    readonly maxActiveCredits: 3;
}, {
    readonly minScore: 71;
    readonly maxScore: 90;
    readonly maxActiveCredits: 6;
}, {
    readonly minScore: 91;
    readonly maxScore: 100;
    readonly maxActiveCredits: 10;
}];
export declare const FACILITATION_FEE_TIERS: readonly [{
    readonly maxAmount: 10000;
    readonly fee: 59;
}, {
    readonly maxAmount: 50000;
    readonly fee: 150;
}, {
    readonly maxAmount: number;
    readonly fee: 500;
}];
export declare const INTEREST_SPLIT: {
    readonly WHOLESALER_PERCENTAGE: 70;
    readonly PLATFORM_PERCENTAGE: 30;
};
export interface SettlementBreakdown {
    principal: number;
    interestTotal: number;
    wholesalerShare: number;
    platformShare: number;
    facilitationFee: number;
}
export declare const KENYA_COUNTIES: readonly ["Mombasa", "Kwale", "Kilifi", "Tana River", "Lamu", "Taita-Taveta", "Garissa", "Wajir", "Mandera", "Marsabit", "Isiolo", "Meru", "Tharaka-Nithi", "Embu", "Kitui", "Machakos", "Makueni", "Nyandarua", "Nyeri", "Kirinyaga", "Murang'a", "Kiambu", "Turkana", "West Pokot", "Samburu", "Trans Nzoia", "Uasin Gishu", "Elgeyo-Marakwet", "Nandi", "Baringo", "Laikipia", "Nakuru", "Narok", "Kajiado", "Kericho", "Bomet", "Kakamega", "Vihiga", "Bungoma", "Busia", "Siaya", "Kisumu", "Homa Bay", "Migori", "Kisii", "Nyamira", "Nairobi"];
export type KenyaCounty = (typeof KENYA_COUNTIES)[number];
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
export declare const CURRENCY: "KES";
export type Currency = typeof CURRENCY;
//# sourceMappingURL=index.d.ts.map