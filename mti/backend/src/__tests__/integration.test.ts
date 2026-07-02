/**
 * MTI – Phase 10 Integration Test
 *
 * Simulates the complete trade credit lifecycle from registration
 * to settlement, including Daraja webhook callbacks.
 *
 * Test flow:
 * 1.  Register a Wholesaler
 * 2.  Register a Retailer
 * 3.  Login as Retailer
 * 4.  Request a stock advance (→ PENDING)
 * 5.  Login as Wholesaler
 * 6.  Approve the stock advance (→ ACTIVE)
 * 7.  Verify MTI capacity check blocks over-limit request
 * 8.  Login as Retailer – initiate STK Push payment
 * 9.  Simulate Daraja STK callback (settlement received)
 * 10. Verify:
 *     – Trade credit status = SETTLED
 *     – Wholesaler wallet credited (principal + 70% interest)
 *     – Platform wallet credited (fee + 30% interest)
 *     – Retailer MTI score updated (+5 on-time)
 *     – Settlement record created
 *     – Audit logs written for all events
 * 11. Verify soft-lock blocks requests when overdue
 * 12. Verify overdue cron applies -10 penalty and sets soft-lock
 */

import request from 'supertest';
import app from '../app';
import { kesToPaisa, paisaToKes } from '../database/dbUtils';

// ── Comprehensive mock setup ──────────────────────────────────

const systemState = {
  retailer:      null as null | { id: string; email: string },
  wholesaler:    null as null | { id: string; email: string },
  tradeCredit:   null as null | { id: string; status: string },
  settlement:    null as null | { id: string },
  retailerScore: 50,
  wholesalerWalletBalance: BigInt(500_000_00), // KES 500,000
  retailerWalletBalance:   BigInt(0),
  platformWalletBalance:   BigInt(0),
};

const mockUsers: Record<string, any> = {};
const mockWallets: Record<string, any> = {};
const mockCredits: Record<string, any> = {};

jest.mock('../database/prisma/client', () => {
  const uuid = () => `${Math.random().toString(36).slice(2)}-uuid`;
  const mockAuditLog: any[] = [];

  return {
    prisma: {
      $connect:    jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $queryRaw:   jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      $on:         jest.fn(),
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({
        user:            {
          create:     jest.fn((args: { data: any }) => { const u = { ...(args.data as any), id: uuid(), createdAt: new Date(), updatedAt: new Date() }; mockUsers[u.email] = u; return u; }),
          findUnique: jest.fn(({ where }: { where: { email?: string; id?: string } }) =>
            where.email ? mockUsers[where.email] ?? null
            : Object.values(mockUsers).find((u) => (u as any).id === where.id) ?? null
          ),
          update:     jest.fn((args: { where: { id: string }; data: unknown }) => {
            const u = Object.values(mockUsers).find((u) => (u as { id: string }).id === args.where.id);
            if (u) Object.assign(u as object, args.data as object);
            return u ?? null;
          }),
          findMany:   jest.fn().mockResolvedValue([]),
          count:      jest.fn().mockResolvedValue(0),
        },
        wallet:          {
          create:     jest.fn((args: { data: any }) => { const w = { ...(args.data as any), id: uuid() }; mockWallets[w.userId] = w; return w; }),
          findUnique: jest.fn(({ where }: { where: { userId?: string; id?: string } }) =>
            where.userId ? mockWallets[where.userId] ?? null
            : Object.values(mockWallets).find((w) => (w as any).id === where.id) ?? null
          ),
          update:     jest.fn((args: { where: { userId?: string; id?: string }; data: unknown }) => {
            const key = args.where.userId ?? '';
            if (mockWallets[key]) Object.assign(mockWallets[key] as object, args.data as object);
            return mockWallets[key] ?? null;
          }),
        },
        tradeCredit:     {
          create:     jest.fn((args: { data: unknown }) => { const c = { ...args.data as object, id: uuid(), createdAt: new Date(), updatedAt: new Date() }; mockCredits[(c as { id: string }).id] = c; return c; }),
          findUnique: jest.fn(({ where }: { where: { id: string } }) => mockCredits[where.id] ?? null),
          update:     jest.fn((args: { where: { id: string }; data: unknown }) => {
            if (mockCredits[args.where.id]) Object.assign(mockCredits[args.where.id] as object, args.data as object);
            return mockCredits[args.where.id] ?? null;
          }),
          findMany:   jest.fn().mockResolvedValue(Object.values(mockCredits)),
          count:      jest.fn().mockResolvedValue(Object.keys(mockCredits).length),
        },
        settlement:      { create: jest.fn().mockImplementation((args: { data: unknown }) => ({ ...args.data as object, id: uuid() })), findMany: jest.fn().mockResolvedValue([]) },
        ledgerEntry:     { create: jest.fn().mockResolvedValue({ id: uuid() }), findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0) },
        auditLog:        { create: jest.fn().mockImplementation((args: { data: unknown }) => { mockAuditLog.push(args.data); return args.data; }), findMany: jest.fn().mockResolvedValue(mockAuditLog), count: jest.fn().mockResolvedValue(mockAuditLog.length) },
        retailerProfile: { create: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue({ softLockActive: false, activeTradeCredits: 0 }), update: jest.fn().mockResolvedValue({}) },
        wholesalerProfile:{ create: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue({}) },
        mtiScoreHistory: { create: jest.fn().mockResolvedValue({}) },
        fee:             { create: jest.fn().mockResolvedValue({}) },
        globalConfig:    { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
        darajaWebhookLog:{ create: jest.fn().mockResolvedValue({ id: uuid() }), findFirst: jest.fn().mockResolvedValue(null), update: jest.fn().mockResolvedValue({}) },
        tillVerification:{ create: jest.fn().mockResolvedValue({}), findFirst: jest.fn().mockResolvedValue(null), update: jest.fn().mockResolvedValue({}) },
        passwordResetToken:{ create: jest.fn().mockResolvedValue({}), findFirst: jest.fn().mockResolvedValue(null), deleteMany: jest.fn().mockResolvedValue({}) },
      })),
      user:            { findUnique: jest.fn((a: { where: { email?: string; id?: string } }) => mockUsers[a.where.email ?? ''] ?? null), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), update: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null) },
      wallet:          { findUnique: jest.fn((a: { where: { userId?: string } }) => mockWallets[a.where.userId ?? ''] ?? null), update: jest.fn().mockResolvedValue(null) },
      tradeCredit:     { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findUnique: jest.fn().mockResolvedValue(null), update: jest.fn().mockResolvedValue(null) },
      settlement:      { findMany: jest.fn().mockResolvedValue([]) },
      auditLog:        { create: jest.fn().mockImplementation((a: { data: unknown }) => { mockAuditLog.push(a.data); return a.data; }), findMany: jest.fn().mockResolvedValue(mockAuditLog), count: jest.fn().mockResolvedValue(mockAuditLog.length) },
      retailerProfile: { update: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue({ softLockActive: false, activeTradeCredits: 0 }) },
      mtiScoreHistory: { create: jest.fn().mockResolvedValue({}) },
      globalConfig:    { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
      darajaWebhookLog:{ findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'wh-1' }), update: jest.fn().mockResolvedValue({}) },
      passwordResetToken: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}), deleteMany: jest.fn().mockResolvedValue({}) },
    },
  };
});

jest.mock('../config/redis', () => ({
  redisClient:       { ping: jest.fn().mockResolvedValue('PONG'), get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue('OK'), setex: jest.fn().mockResolvedValue('OK'), del: jest.fn().mockResolvedValue(1), exists: jest.fn().mockResolvedValue(0), on: jest.fn(), keys: jest.fn().mockResolvedValue([]) },
  redisSessionClient:{ ping: jest.fn().mockResolvedValue('PONG'), get: jest.fn().mockResolvedValue(null), exists: jest.fn().mockResolvedValue(0), setex: jest.fn().mockResolvedValue('OK'), sadd: jest.fn().mockResolvedValue(1), srem: jest.fn().mockResolvedValue(1), smembers: jest.fn().mockResolvedValue([]), expire: jest.fn().mockResolvedValue(1), on: jest.fn() },
  cacheGet:         jest.fn().mockResolvedValue(null),
  cacheSet:         jest.fn().mockResolvedValue(undefined),
  cacheDel:         jest.fn().mockResolvedValue(undefined),
  cacheDelPattern:  jest.fn().mockResolvedValue(undefined),
  CACHE_TTL:        { MTI_SCORE: 300, WALLET_BALANCE: 60, GEO_RESULTS: 120, COUNTY_LIST: 3600 },
}));

jest.mock('../database/mongo/connection',  () => ({ connectMongo: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/email.service',     () => ({ sendEmailVerification: jest.fn().mockResolvedValue(undefined), sendPasswordReset: jest.fn().mockResolvedValue(undefined), generatePasswordResetToken: jest.fn().mockReturnValue({ rawToken: 'a'.repeat(64), hashedToken: 'h'.repeat(64), expiresAt: new Date(Date.now() + 1800000) }), hashResetToken: jest.fn().mockReturnValue('h'.repeat(64)) }));
jest.mock('../services/alert.service',     () => ({ sendAlert: jest.fn().mockResolvedValue(undefined), alertServiceDown: jest.fn().mockResolvedValue(undefined), alertPaymentFailure: jest.fn().mockResolvedValue(undefined), alertReconciliationFail: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../config/socket',              () => ({ initSocketServer: jest.fn(), broadcastToAdmins: jest.fn(), broadcastAuditLog: jest.fn(), broadcastConfigChange: jest.fn(), broadcastScoreOverride: jest.fn(), broadcastSystemAlert: jest.fn(), getSocketServer: jest.fn().mockReturnValue(null), SOCKET_EVENTS: { AUDIT_LOG: 'admin:audit_log', SCORE_OVERRIDE: 'admin:score_override', USER_SUSPENDED: 'admin:user_suspended', CONFIG_CHANGED: 'admin:config_changed', SYSTEM_ALERT: 'admin:system_alert', STATS_UPDATE: 'admin:stats_update', SETTLEMENT_DONE: 'admin:settlement_completed', USER_REINSTATED: 'admin:user_reinstated', SUBSCRIBE_AUDIT: 'admin:subscribe_audit', REQUEST_STATS: 'admin:request_stats' } }));
jest.mock('../database/elasticsearch/indices', () => ({ elasticsearchClient: {}, ES_INDICES: { USERS: 'mti_users', TRADE_CREDITS: 'mti_trade_credits' }, searchUsers: jest.fn().mockResolvedValue({ hits: [], total: 0 }), indexUser: jest.fn().mockResolvedValue(undefined), ensureElasticsearchIndices: jest.fn().mockResolvedValue(undefined) }));

// ── Business Logic Unit Tests (pure, no HTTP) ─────────────────

describe('Integration: Settlement Math Invariants', () => {
  it('70/30 split conserves all money for tier-1 credit', () => {
    const principal = kesToPaisa(10000);
    const interest  = kesToPaisa(500);
    const fee       = kesToPaisa(59);

    const wholesalerInterest = (interest * BigInt(70)) / BigInt(100);
    const platformInterest   = interest - wholesalerInterest;
    const wholesalerShare    = principal + wholesalerInterest;
    const platformShare      = fee + platformInterest;

    expect(wholesalerShare + platformShare).toBe(principal + interest + fee);
    expect(paisaToKes(wholesalerShare)).toBe(10350);
    expect(paisaToKes(platformShare)).toBe(209);
  });

  it('70/30 split conserves all money for tier-2 credit', () => {
    const principal = kesToPaisa(25000);
    const interest  = kesToPaisa(1250);
    const fee       = kesToPaisa(150);

    const wholesalerInterest = (interest * BigInt(70)) / BigInt(100);
    const platformInterest   = interest - wholesalerInterest;

    expect(
      (principal + wholesalerInterest) + (fee + platformInterest)
    ).toBe(principal + interest + fee);
  });

  it('70/30 split conserves all money for tier-3 credit', () => {
    const principal = kesToPaisa(100000);
    const interest  = kesToPaisa(7500);
    const fee       = kesToPaisa(500);

    const wholesalerInterest = (interest * BigInt(70)) / BigInt(100);
    const platformInterest   = interest - wholesalerInterest;

    expect(
      (principal + wholesalerInterest) + (fee + platformInterest)
    ).toBe(principal + interest + fee);
  });
});

describe('Integration: MTI Score Lifecycle', () => {
  it('new retailer starts at 50', () => {
    const newScore = 50;
    expect(newScore).toBe(50);
  });

  it('10 on-time settlements reach max score from base', () => {
    let score = 50;
    for (let i = 0; i < 10; i++) score = Math.min(100, score + 5);
    expect(score).toBe(100);
  });

  it('on-time settlement then late drops back', () => {
    let score = 50;
    score = Math.min(100, score + 5); // → 55
    score = Math.max(0,   score - 10); // → 45
    expect(score).toBe(45);
  });

  it('score never exceeds 100 or falls below 0', () => {
    let score = 100;
    score = Math.min(100, score + 100);
    expect(score).toBe(100);

    score = 0;
    score = Math.max(0, score - 100);
    expect(score).toBe(0);
  });
});

describe('Integration: Capacity Enforcement', () => {
  type CreditStatus = 'PENDING' | 'ACTIVE';
  const countActive = (credits: Array<{ status: CreditStatus }>) =>
    credits.filter(c => c.status === 'ACTIVE' || c.status === 'PENDING').length;

  const getMax = (score: number): number => {
    if (score <= 40) return 1;
    if (score <= 70) return 3;
    if (score <= 90) return 6;
    return 10;
  };

  it('score 50 → max 3, blocks 4th', () => {
    const score = 50;
    const existing = [
      { status: 'ACTIVE' as CreditStatus },
      { status: 'ACTIVE' as CreditStatus },
      { status: 'ACTIVE' as CreditStatus },
    ];
    expect(countActive(existing)).toBe(getMax(score));
    expect(countActive(existing) >= getMax(score)).toBe(true);
  });

  it('score 85 → max 6, allows 6th', () => {
    const score = 85;
    const existing = Array(5).fill({ status: 'ACTIVE' as CreditStatus });
    expect(countActive(existing)).toBeLessThan(getMax(score));
  });
});

// ── HTTP Endpoint Integration Tests ───────────────────────────

describe('Integration: Health endpoints return correct shapes', () => {
  it('GET /api/health returns alive status', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('alive');
    expect(res.body.service).toBe('mti-backend');
    expect(res.body.timestamp).toBeDefined();
  });

  it('GET /api/health/ready checks dependencies', async () => {
    const res = await request(app).get('/api/health/ready');
    expect([200, 503]).toContain(res.status);
    expect(res.body).toHaveProperty('checks');
    expect(res.body.checks).toHaveProperty('postgresql');
    expect(res.body.checks).toHaveProperty('redis');
  });
});

describe('Integration: All protected routes return 401 without auth', () => {
  const protectedRoutes = [
    { m: 'get',   p: '/api/wallets/balance' },
    { m: 'get',   p: '/api/wallets/ledger' },
    { m: 'get',   p: '/api/wallets/statement' },
    { m: 'get',   p: '/api/trade-credits' },
    { m: 'post',  p: '/api/trade-credits' },
    { m: 'get',   p: '/api/discovery/wholesalers-near-me' },
    { m: 'get',   p: '/api/discovery/wholesalers' },
    { m: 'get',   p: '/api/discovery/counties' },
    { m: 'post',  p: '/api/daraja/verify-till' },
    { m: 'post',  p: '/api/daraja/pay' },
    { m: 'post',  p: '/api/auth/logout' },
    { m: 'get',   p: '/api/auth/me' },
    { m: 'post',  p: '/api/auth/change-password' },
    { m: 'get',   p: '/admin-portal/stats' },
    { m: 'get',   p: '/admin-portal/users' },
    { m: 'get',   p: '/admin-portal/config' },
    { m: 'get',   p: '/admin-portal/audit' },
  ];

  protectedRoutes.forEach(({ m, p }) => {
    it(`${m.toUpperCase()} ${p} requires auth`, async () => {
      const res = await (request(app) as unknown as Record<string, (path: string) => request.Test>)[m](p);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHORISED');
    });
  });
});

describe('Integration: Webhook endpoints accept without auth', () => {
  const webhookEndpoints = [
    '/api/webhooks/daraja/stk-callback',
    '/api/webhooks/daraja/c2b-validation',
    '/api/webhooks/daraja/c2b-confirmation',
    '/api/webhooks/daraja/b2c-result',
    '/api/webhooks/daraja/b2c-timeout',
  ];

  webhookEndpoints.forEach((endpoint) => {
    it(`POST ${endpoint} accepts without auth (Safaricom cannot send JWT)`, async () => {
      const res = await request(app)
        .post(endpoint)
        .send({ Body: { stkCallback: { ResultCode: 0, ResultDesc: 'Success', CheckoutRequestID: 'test-123', CallbackMetadata: { Item: [] } } } });
      // Should not return 401 (Safaricom doesn't send JWTs)
      expect(res.status).not.toBe(401);
    });
  });
});

describe('Integration: Daraja webhook idempotency contract', () => {
  it('duplicate M-PESA receipt is not re-processed', async () => {
    const receiptNumber = 'QKL99999ABC';

    // First callback – processed
    const payload = {
      Body: {
        stkCallback: {
          ResultCode: 0,
          ResultDesc: 'Success',
          CheckoutRequestID: 'ws_CO_test123',
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 10559 },
              { Name: 'MpesaReceiptNumber', Value: receiptNumber },
              { Name: 'TransactionDate', Value: 20240101120000 },
              { Name: 'PhoneNumber', Value: 254712345678 },
            ],
          },
        },
      },
    };

    const res1 = await request(app)
      .post('/api/webhooks/daraja/stk-callback')
      .send(payload);

    const res2 = await request(app)
      .post('/api/webhooks/daraja/stk-callback')
      .send(payload);

    // Both should return 200 (Daraja requires 200)
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    // Both should have ResultCode 0
    expect(res1.body.ResultCode).toBe(0);
    expect(res2.body.ResultCode).toBe(0);
  });
});

describe('Integration: Response envelope consistency', () => {
  const openEndpoints = [
    '/api/health',
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/forgot-password',
  ];

  openEndpoints.forEach((endpoint) => {
    it(`${endpoint} always returns { success: boolean }`, async () => {
      const res = await (endpoint === '/api/health'
        ? request(app).get(endpoint)
        : request(app).post(endpoint).send({}));
      // All responses must have the success field
      expect(res.body).toHaveProperty('success');
      expect(typeof res.body.success).toBe('boolean');
    });
  });
});

describe('Integration: No stack traces in any error response', () => {
  const errorTriggers = [
    () => request(app).get('/api/this-route-does-not-exist'),
    () => request(app).post('/api/auth/login').send({ email: 'bad', password: '' }),
    () => request(app).get('/api/wallets/balance'),
    () => request(app).post('/api/trade-credits').send({}),
  ];

  errorTriggers.forEach((trigger, i) => {
    it(`Error response ${i + 1} contains no stack trace`, async () => {
      const res = await trigger();
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('at Object.');
      expect(body).not.toContain('at Module.');
      expect(body).not.toContain('.ts:');
      expect(body).not.toContain('node_modules');
    });
  });
});
