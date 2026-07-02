/**
 * MTI – API Client (Phase 9 – Extended)
 *
 * Typed fetch wrapper for all backend requests.
 * Covers: auth, wallets, trade credits, settlements, discovery, daraja, admin.
 */

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? '';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ApiResponse<T> {
  success: boolean;
  data?:   T;
  message?: string;
  code?:   string;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const json = await res.json() as ApiResponse<T>;
  if (!res.ok || !json.success) {
    throw new ApiError(json.code ?? 'UNKNOWN_ERROR', json.message ?? 'An unexpected error occurred.', res.status);
  }
  return json.data as T;
}

export const api = {
  get:    <T>(path: string)                => apiFetch<T>(path),
  post:   <T>(path: string, body: unknown) => apiFetch<T>(path, { method: 'POST',   body: JSON.stringify(body) }),
  patch:  <T>(path: string, body: unknown) => apiFetch<T>(path, { method: 'PATCH',  body: JSON.stringify(body) }),
  put:    <T>(path: string, body: unknown) => apiFetch<T>(path, { method: 'PUT',    body: JSON.stringify(body) }),
  delete: <T>(path: string)                => apiFetch<T>(path, { method: 'DELETE' }),
};

// ── Auth ──────────────────────────────────────────────────────

export interface User {
  id:             string;
  email:          string;
  phoneNumber:    string;
  role:           'RETAILER' | 'WHOLESALER' | 'SUPER_ADMIN';
  status:         string;
  fullName:       string;
  businessName:   string;
  county:         string;
  mtiScore:       number;
  twoFaEnabled:   boolean;
  emailVerified:  boolean;
  tillVerified:   boolean;
  mpesaTillNumber?: string;
  mpesaPochiNumber?: string;
  createdAt:      string;
}

export const authApi = {
  me:       ()                  => api.get<{ user: User }>('/api/auth/me'),
  register: (body: unknown)     => api.post<{ user: User }>('/api/auth/register', body),
  logout:         ()                  => api.post<void>('/api/auth/logout', {}),
  refresh:        ()                  => api.post<{ user: User }>('/api/auth/refresh', {}),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    api.post<void>('/api/auth/change-password', body),
  forgotPassword: (email: string) =>
    api.post<void>('/api/auth/forgot-password', { email }),
  resetPassword:  (body: { token: string; newPassword: string }) =>
    api.post<void>('/api/auth/reset-password', body),
  setup2fa:   () =>
    api.post<{ qrCodeDataUrl: string; manualEntryKey: string }>('/api/auth/2fa/setup', {}),
  confirm2fa: (body: { totpCode: string }) =>
    api.post<void>('/api/auth/2fa/confirm', body),
  disable2fa: (body: { totpCode: string }) =>
    api.post<void>('/api/auth/2fa/disable', body),
  login: (body: { email: string; password: string; totpCode?: string }) =>
    api.post<{ user?: User; requiresTwoFa?: boolean; userId?: string }>('/api/auth/login', body),
};

// ── Wallet ────────────────────────────────────────────────────

export interface WalletBalance {
  walletId:           string;
  currency:           string;
  balanceKes:         number;
  lockedKes:          number;
  availableKes:       number;
  balanceFormatted:   string;
  availableFormatted: string;
  lastUpdated:        string;
}

export interface LedgerEntry {
  id:               string;
  entryType:        'DEBIT' | 'CREDIT';
  category:         string;
  amountKes:        number;
  balanceAfterKes:  number;
  description:      string;
  entryDate:        string;
  tradeCreditId?:   string | null;
  settlementId?:    string | null;
}

export interface LedgerPage {
  entries:    LedgerEntry[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export const walletApi = {
  balance:   ()                     => api.get<WalletBalance>('/api/wallets/balance'),
  ledger:    (params?: { page?: number; limit?: number; from?: string; to?: string }) => {
    const q = new URLSearchParams(params as Record<string, string>).toString();
    return api.get<LedgerPage>(`/api/wallets/ledger${q ? `?${q}` : ''}`);
  },
  statement: ()                     => api.get<{ statement: unknown }>('/api/wallets/statement'),
};

// ── Trade Credits ─────────────────────────────────────────────

export type TradeCreditStatus = 'PENDING' | 'ACTIVE' | 'SETTLED' | 'OVERDUE' | 'DECLINED' | 'CANCELLED';

export interface TradeCredit {
  id:                        string;
  retailerId:                string;
  wholesalerId:              string;
  retailerName?:             string;
  wholesalerName?:           string;
  principalPaisa:            string;   // BigInt serialised as string
  principalKes:              number;
  interestRatePct:           number;
  interestPaisa:             string;
  interestKes:               number;
  facilitationFeePaisa:      string;
  facilitationFeeKes:        number;
  totalDuePaisa:             string;
  totalDueKes:               number;
  status:                    TradeCreditStatus;
  requestedAt:               string;
  approvedAt?:               string | null;
  dueDate?:                  string | null;
  settledAt?:                string | null;
  declinedReason?:           string | null;
  retailerMtiScoreAtRequest: number;
  creditPeriodDays:          number;
  goodsDescription?:         string | null;
}

export interface TradeCreditCapacity {
  mtiScore:          number;
  maxActiveCredits:  number;
  activeCredits:     number;
  availableSlots:    number;
  softLockActive:    boolean;
  canRequest:        boolean;
  blockReason?:      string;
}

export interface FeeQuote {
  principalKes:    number;
  facilitationFee: number;
  feeTier:         string;
  interestKes:     number;
  totalDueKes:     number;
  wholesalerShareKes: number;
  platformShareKes:   number;
}

export const tradeCreditApi = {
  capacity: ()   => api.get<TradeCreditCapacity>('/api/trade-credits/capacity'),
  score:    ()   => api.get<{ score: number; history: unknown[] }>('/api/trade-credits/score'),

  feeQuote: (principalKes: number, interestRatePct: number) =>
    api.get<FeeQuote>(`/api/trade-credits/fee-quote?principalKes=${principalKes}&interestRatePct=${interestRatePct}`),

  list: (params?: { status?: string; page?: number; limit?: number }) => {
    const q = new URLSearchParams(params as Record<string, string>).toString();
    return api.get<{ tradeCredits: TradeCredit[]; total: number; pagination: { page: number; limit: number; total: number; totalPages: number } }>(`/api/trade-credits${q ? `?${q}` : ''}`);
  },

  get: (id: string) => api.get<{ tradeCredit: TradeCredit }>(`/api/trade-credits/${id}`),

  request: (body: {
    wholesalerId:    string;
    principalKes:    number;
    interestRatePct: number;
    creditPeriodDays: number;
    goodsDescription?: string;
  }) => api.post<{ tradeCredit: TradeCredit }>('/api/trade-credits', body),

  approve: (id: string, body?: { creditPeriodDays?: number }) =>
    api.patch<{ tradeCredit: TradeCredit }>(`/api/trade-credits/${id}/approve`, body ?? {}),

  decline: (id: string, reason: string) =>
    api.patch<{ tradeCredit: TradeCredit }>(`/api/trade-credits/${id}/decline`, { reason }),

  cancel: (id: string) =>
    api.delete<void>(`/api/trade-credits/${id}`),
};

// ── Daraja (M-PESA) ───────────────────────────────────────────

export const darajaApi = {
  verifyTill:  (tillNumber: string) =>
    api.post<{ checkoutRequestId: string; message: string }>('/api/daraja/verify-till', { tillNumber }),

  verifyPochi: (pochiNumber: string) =>
    api.post<{ checkoutRequestId: string; message: string }>('/api/daraja/verify-pochi', { pochiNumber }),

  pay: (tradeCreditId: string) =>
    api.post<{ checkoutRequestId: string; message: string; totalDueKes: number }>('/api/daraja/pay', { tradeCreditId }),

  stkStatus: (checkoutRequestId: string) =>
    api.get<{ status: string; resultCode?: number; resultDesc?: string }>(`/api/daraja/status/${checkoutRequestId}`),
};

// ── Discovery ─────────────────────────────────────────────────

export interface NearbyUser {
  id: string; businessName: string; county: string;
  mtiScore: number; latitude: number; longitude: number; distanceKm: number;
}
export interface NearbyResult {
  wholesalers?: NearbyUser[]; retailers?: NearbyUser[];
  total: number; radiusKm: number; queryTimeMs: number; fromCache: boolean;
  centre: { latitude: number; longitude: number };
}
export interface DirectoryUser {
  id: string; businessName: string; county: string; subCounty?: string;
  mtiScore: number; latitude?: number; longitude?: number; tillVerified: boolean; createdAt: string;
}

export const discoveryApi = {
  wholesalersNearMe: (lat: number, lng: number, radiusKm = 10) =>
    api.get<NearbyResult>(`/api/discovery/wholesalers-near-me?lat=${lat}&lng=${lng}&radius=${radiusKm}`),
  retailersNearMe: (lat: number, lng: number, radiusKm = 10) =>
    api.get<NearbyResult>(`/api/discovery/retailers-near-me?lat=${lat}&lng=${lng}&radius=${radiusKm}`),
  wholesalers: (params?: { county?: string; page?: number; search?: string }) => {
    const q = new URLSearchParams(params as Record<string, string>).toString();
    return api.get<{ wholesalers: DirectoryUser[]; pagination: unknown }>(`/api/discovery/wholesalers${q ? `?${q}` : ''}`);
  },
  counties: () => api.get<{ counties: string[]; total: number }>('/api/discovery/counties'),
  countyStats: () => api.get<{ counties: Array<{ county: string; wholesalers: number; retailers: number }> }>('/api/discovery/county-stats'),
  updateLocation: (latitude: number, longitude: number) =>
    api.post<{ latitude: number; longitude: number }>('/api/discovery/location', { latitude, longitude }),
};

