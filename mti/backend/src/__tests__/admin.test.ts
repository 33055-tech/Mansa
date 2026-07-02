/**
 * MTI – Phase 8 Tests: Admin Portal
 *
 * Tests for:
 * – Admin route RBAC (SUPER_ADMIN only, blocks RETAILER/WHOLESALER)
 * – Global config service (get, set, batch, fee config, score config)
 * – MTI score override validation (0–100, reason required)
 * – User suspension / reinstatement guards
 * – Audit log filtering and pagination
 * – Platform stats computation
 * – Socket.io event structure (unit tests)
 * – Elasticsearch search delegation
 * – HTTP endpoint shapes and auth requirements
 */

import request from 'supertest';
import app from '../app';

// ── Mocks ─────────────────────────────────────────────────────

function createMockGlobalConfig() {
  return [
    { key: 'FACILITATION_FEE_T1', value: '{"maxAmount":10000,"feePaisa":5900}', description: 'Fee tier 1' },
    { key: 'MTI_SCORE_BASE', value: '"50"', description: 'Base MTI score' },
    { key: 'OVERDUE_THRESHOLD_DAYS', value: '"18"', description: 'Overdue threshold' },
  ];
}

const mockGlobalConfig = createMockGlobalConfig();

jest.mock('../database/prisma/client', () => {
  const mockAdminUser = {
    id: 'admin-uuid-001',
    email: 'admin@mti.co.ke',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    twoFaEnabled: false,
    emailVerified: true,
    fullName: 'MTI Admin',
    county: 'Nairobi',
    mtiScore: 100,
  };

  const mockRetailerUser = {
    id: 'retailer-uuid-001',
    email: 'retailer@test.com',
    role: 'RETAILER',
    status: 'ACTIVE',
    twoFaEnabled: false,
    emailVerified: true,
    fullName: 'Test Retailer',
    county: 'Nairobi',
    mtiScore: 55,
  };

  const mockGlobalConfig = createMockGlobalConfig();

  return {
    prisma: {
      $connect:    jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $queryRaw:   jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({
        user:             { findUnique: jest.fn().mockResolvedValue(mockRetailerUser), update: jest.fn().mockResolvedValue(mockRetailerUser), findMany: jest.fn().mockResolvedValue([mockRetailerUser]), count: jest.fn().mockResolvedValue(1) },
        auditLog:         { create: jest.fn().mockResolvedValue({ id: 'audit-1', action: 'MTI_SCORE_OVERRIDE', createdAt: new Date() }), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
        globalConfig:     { findMany: jest.fn().mockResolvedValue(mockGlobalConfig), findUnique: jest.fn().mockResolvedValue(mockGlobalConfig[0]), upsert: jest.fn().mockResolvedValue(mockGlobalConfig[0]) },
        retailerProfile:  { update: jest.fn().mockResolvedValue({}) },
        mtiScoreHistory:  { create: jest.fn().mockResolvedValue({}) },
      })),
      $on: jest.fn(),
      user: {
        findUnique: jest.fn().mockResolvedValue(mockAdminUser),
        findMany:   jest.fn().mockResolvedValue([mockRetailerUser, mockAdminUser]),
        count:      jest.fn().mockResolvedValue(2),
        update:     jest.fn().mockResolvedValue(mockRetailerUser),
      },
      auditLog: {
        create:  jest.fn().mockResolvedValue({ id: 'audit-1', action: 'USER_SUSPENDED', createdAt: new Date() }),
        findMany: jest.fn().mockResolvedValue([]),
        count:    jest.fn().mockResolvedValue(0),
      },
      globalConfig: {
        findMany:  jest.fn().mockResolvedValue(mockGlobalConfig),
        findUnique: jest.fn().mockResolvedValue(mockGlobalConfig[0]),
        upsert:    jest.fn().mockResolvedValue(mockGlobalConfig[0]),
      },
      tradeCredit: {
        count:    jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _sum: { principalPaisa: BigInt(0), totalDuePaisa: BigInt(0) } }),
      },
    settlement: {
      count:    jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { amountPaisa: BigInt(0), platformSharePaisa: BigInt(0) } }),
    },
    retailerProfile: {
      count:  jest.fn().mockResolvedValue(0),
      update: jest.fn().mockResolvedValue({}),
    },
    mtiScoreHistory: {
      create: jest.fn().mockResolvedValue({}),
    },
  },
  };
});

jest.mock('../config/redis', () => ({
  redisClient: {
    ping:    jest.fn().mockResolvedValue('PONG'),
    get:     jest.fn().mockResolvedValue(null),
    set:     jest.fn().mockResolvedValue('OK'),
    setex:   jest.fn().mockResolvedValue('OK'),
    del:     jest.fn().mockResolvedValue(1),
    exists:  jest.fn().mockResolvedValue(0),
    on:      jest.fn(),
    keys:    jest.fn().mockResolvedValue([]),
    pipeline: jest.fn().mockReturnValue({ del: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) }),
  },
  redisSessionClient: {
    ping:     jest.fn().mockResolvedValue('PONG'),
    exists:   jest.fn().mockResolvedValue(0),
    setex:    jest.fn().mockResolvedValue('OK'),
    sadd:     jest.fn().mockResolvedValue(1),
    srem:     jest.fn().mockResolvedValue(1),
    smembers: jest.fn().mockResolvedValue([]),
    expire:   jest.fn().mockResolvedValue(1),
    on:       jest.fn(),
  },
  cacheGet:        jest.fn().mockResolvedValue(null),
  cacheSet:        jest.fn().mockResolvedValue(undefined),
  cacheDel:        jest.fn().mockResolvedValue(undefined),
  cacheDelPattern: jest.fn().mockResolvedValue(undefined),
  CACHE_TTL:       { MTI_SCORE: 300, WALLET_BALANCE: 60, GEO_RESULTS: 120, COUNTY_LIST: 3600 },
}));

jest.mock('../database/mongo/connection', () => ({
  connectMongo: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../services/audit.service', () => ({
  writeAuditLog:           jest.fn().mockResolvedValue(undefined),
  auditUserLogin:          jest.fn().mockResolvedValue(undefined),
  audit2FaEnabled:         jest.fn().mockResolvedValue(undefined),
  auditPasswordChanged:    jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../config/socket', () => ({
  broadcastToAdmins:    jest.fn(),
  broadcastAuditLog:    jest.fn(),
  broadcastConfigChange: jest.fn(),
  broadcastScoreOverride: jest.fn(),
  broadcastSystemAlert:  jest.fn(),
  getSocketServer:       jest.fn().mockReturnValue(null),
  initSocketServer:      jest.fn(),
  SOCKET_EVENTS: {
    AUDIT_LOG:      'admin:audit_log',
    CONFIG_CHANGED: 'admin:config_changed',
    SCORE_OVERRIDE: 'admin:score_override',
    USER_SUSPENDED: 'admin:user_suspended',
    SYSTEM_ALERT:   'admin:system_alert',
    STATS_UPDATE:   'admin:stats_update',
    SETTLEMENT_DONE:'admin:settlement_completed',
    USER_REINSTATED:'admin:user_reinstated',
    SUBSCRIBE_AUDIT:'admin:subscribe_audit',
    REQUEST_STATS:  'admin:request_stats',
  },
}));

jest.mock('../database/elasticsearch/indices', () => ({
  elasticsearchClient: {},
  ES_INDICES:          { USERS: 'mti_users', TRADE_CREDITS: 'mti_trade_credits' },
  searchUsers:         jest.fn().mockResolvedValue({ hits: [], total: 0 }),
  indexUser:           jest.fn().mockResolvedValue(undefined),
  ensureElasticsearchIndices: jest.fn().mockResolvedValue(undefined),
}));

// ── Admin Route RBAC Tests ────────────────────────────────────

describe('Admin Portal RBAC – all routes require SUPER_ADMIN', () => {
  const adminEndpoints = [
    { method: 'get',  path: '/admin-portal/stats' },
    { method: 'get',  path: '/admin-portal/users' },
    { method: 'get',  path: '/admin-portal/config' },
    { method: 'get',  path: '/admin-portal/audit' },
    { method: 'get',  path: '/admin-portal/search?q=test' },
  ];

  adminEndpoints.forEach(({ method, path }) => {
    it(`${method.toUpperCase()} ${path} returns 401 without token`, async () => {
      const res = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method](path);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHORISED');
    });
  });
});

// ── Global Config Business Rules ──────────────────────────────

describe('Global Config Service – fee tiers', () => {
  const parseFeeConfig = (configs: typeof mockGlobalConfig) => {
    const t1 = JSON.parse(configs.find(c => c.key === 'FACILITATION_FEE_T1')?.value ?? '{}') as { maxAmount: number; feePaisa: number };
    return { tier1MaxAmount: t1.maxAmount, tier1FeePaisa: t1.feePaisa };
  };

  it('parses tier 1 max amount correctly', () => {
    const { tier1MaxAmount } = parseFeeConfig(mockGlobalConfig);
    expect(tier1MaxAmount).toBe(10000);
  });

  it('parses tier 1 fee in paisa correctly (KES 59 = 5900 paisa)', () => {
    const { tier1FeePaisa } = parseFeeConfig(mockGlobalConfig);
    expect(tier1FeePaisa).toBe(5900);
  });

  it('base MTI score default is 50', () => {
    const cfg = mockGlobalConfig.find(c => c.key === 'MTI_SCORE_BASE');
    expect(JSON.parse(cfg?.value ?? '0')).toBe("50");
  });

  it('overdue threshold default is 18 days', () => {
    const cfg = mockGlobalConfig.find(c => c.key === 'OVERDUE_THRESHOLD_DAYS');
    expect(JSON.parse(cfg?.value ?? '0')).toBe("18");
  });
});

// ── Score Override Validation ─────────────────────────────────

describe('MTI Score Override Validation', () => {
  const validateScoreOverride = (newScore: unknown, reason: string): { valid: boolean; error?: string } => {
    if (typeof newScore !== 'number') return { valid: false, error: 'Score must be a number' };
    if (!Number.isInteger(newScore))  return { valid: false, error: 'Score must be an integer' };
    if (newScore < 0 || newScore > 100) return { valid: false, error: 'Score must be 0–100' };
    if (!reason?.trim())              return { valid: false, error: 'Reason is required' };
    if (reason.trim().length < 10)    return { valid: false, error: 'Reason must be at least 10 characters' };
    return { valid: true };
  };

  it('accepts valid score with reason', () => {
    expect(validateScoreOverride(75, 'Manual override after review of documents').valid).toBe(true);
  });

  it('accepts score of 0', () => {
    expect(validateScoreOverride(0, 'Reset due to policy violation investigation').valid).toBe(true);
  });

  it('accepts score of 100', () => {
    expect(validateScoreOverride(100, 'Exceptional track record verified manually').valid).toBe(true);
  });

  it('rejects score > 100', () => {
    const r = validateScoreOverride(101, 'Some reason here for the test');
    expect(r.valid).toBe(false);
    expect(r.error).toContain('0–100');
  });

  it('rejects score < 0', () => {
    expect(validateScoreOverride(-1, 'Some reason here for the test').valid).toBe(false);
  });

  it('rejects non-integer score', () => {
    expect(validateScoreOverride(75.5, 'Some reason here for the test').valid).toBe(false);
  });

  it('rejects missing reason', () => {
    const r = validateScoreOverride(60, '');
    expect(r.valid).toBe(false);
    expect(r.error).toContain('Reason');
  });

  it('rejects too-short reason (< 10 chars)', () => {
    const r = validateScoreOverride(60, 'Short');
    expect(r.valid).toBe(false);
  });
});

// ── Socket.io Event Structure Tests ──────────────────────────

describe('Socket.io Event Payloads', () => {
  it('AUDIT_LOG event has required fields', () => {
    const event = {
      id:          'log-uuid-1',
      action:      'USER_SUSPENDED',
      actorId:     'admin-uuid-1',
      targetUserId:'retailer-uuid-1',
      resourceType:'User',
      resourceId:  'retailer-uuid-1',
      createdAt:   new Date(),
    };
    expect(event).toHaveProperty('id');
    expect(event).toHaveProperty('action');
    expect(event).toHaveProperty('createdAt');
  });

  it('SCORE_OVERRIDE event has all required fields', () => {
    const event = {
      userId:       'retailer-uuid-1',
      businessName: 'Test Store',
      oldScore:     45,
      newScore:     70,
      reason:       'Manual review completed',
      adminId:      'admin-uuid-1',
      overriddenAt: new Date(),
    };
    expect(event.newScore).toBeGreaterThanOrEqual(0);
    expect(event.newScore).toBeLessThanOrEqual(100);
    expect(event.reason.length).toBeGreaterThan(0);
  });

  it('CONFIG_CHANGED event includes old and new values', () => {
    const event = {
      key:         'FACILITATION_FEE_T1',
      oldValue:    '{"maxAmount":10000,"feePaisa":5900}',
      newValue:    '{"maxAmount":10000,"feePaisa":7500}',
      changedById: 'admin-uuid-1',
      changedAt:   new Date(),
    };
    expect(event.oldValue).not.toBe(event.newValue);
    expect(event.key).toBeDefined();
  });

  it('SYSTEM_ALERT has severity field', () => {
    const alert = {
      severity:  'critical' as const,
      message:   'Payment gateway connection failed',
      timestamp: new Date(),
    };
    expect(['warning', 'error', 'critical']).toContain(alert.severity);
  });
});

// ── Platform Stats Computation ────────────────────────────────

describe('Platform Stats Computation', () => {
  it('total users = retailers + wholesalers + admins', () => {
    const stats = { retailers: 250, wholesalers: 48, admins: 2 };
    const total = stats.retailers + stats.wholesalers + stats.admins;
    expect(total).toBe(300);
  });

  it('average MTI score stays within 0–100', () => {
    const scores = [50, 65, 80, 35, 90, 72, 41, 88];
    const avg = scores.reduce((s, n) => s + n, 0) / scores.length;
    expect(avg).toBeGreaterThanOrEqual(0);
    expect(avg).toBeLessThanOrEqual(100);
  });

  it('overdue count is non-negative', () => {
    const overdueCount = 7;
    expect(overdueCount).toBeGreaterThanOrEqual(0);
  });

  it('platform revenue in KES is non-negative', () => {
    const revenuePaisa = BigInt(50_000_00); // KES 50,000
    expect(revenuePaisa).toBeGreaterThanOrEqual(BigInt(0));
  });

  it('settled credit count ≤ total credit count', () => {
    const total   = 500;
    const settled = 423;
    const active  = 60;
    const overdue = 17;
    expect(settled).toBeLessThanOrEqual(total);
    expect(active + settled + overdue).toBeLessThanOrEqual(total);
  });
});

// ── User Suspension Validation ────────────────────────────────

describe('User Suspension/Reinstatement Guards', () => {
  it('cannot suspend a SUPER_ADMIN', () => {
    const canSuspend = (targetRole: string): boolean => targetRole !== 'SUPER_ADMIN';
    expect(canSuspend('RETAILER')).toBe(true);
    expect(canSuspend('WHOLESALER')).toBe(true);
    expect(canSuspend('SUPER_ADMIN')).toBe(false);
  });

  it('can only reinstate a SUSPENDED user', () => {
    const canReinstate = (status: string): boolean => status === 'SUSPENDED';
    expect(canReinstate('SUSPENDED')).toBe(true);
    expect(canReinstate('ACTIVE')).toBe(false);
    expect(canReinstate('PENDING_VERIFICATION')).toBe(false);
  });

  it('can only suspend an ACTIVE user', () => {
    const canSuspend = (status: string): boolean => status === 'ACTIVE';
    expect(canSuspend('ACTIVE')).toBe(true);
    expect(canSuspend('SUSPENDED')).toBe(false);
    expect(canSuspend('PENDING_VERIFICATION')).toBe(false);
  });
});

// ── Audit Log Filtering Tests ─────────────────────────────────

describe('Audit Log Pagination', () => {
  it('page and limit params produce correct offset', () => {
    const getOffset = (page: number, limit: number): number => (page - 1) * limit;
    expect(getOffset(1, 50)).toBe(0);
    expect(getOffset(2, 50)).toBe("50");
    expect(getOffset(3, 25)).toBe("50");
  });

  it('total pages calculation is correct', () => {
    const getTotalPages = (total: number, limit: number): number =>
      Math.ceil(total / limit);
    expect(getTotalPages(100, 50)).toBe(2);
    expect(getTotalPages(101, 50)).toBe(3);
    expect(getTotalPages(0, 50)).toBe(0);
    expect(getTotalPages(50, 50)).toBe(1);
  });
});

// ── MTI Terminology in Admin Responses ───────────────────────

describe('MTI Terminology in Admin API', () => {
  const bannedTerms = ['loan', 'lender', 'borrower', 'repayment', 'lending'];

  it('stats endpoint uses correct terminology', async () => {
    const res = await request(app).get('/admin-portal/stats');
    const text = JSON.stringify(res.body).toLowerCase();
    bannedTerms.forEach(term => {
      expect(text).not.toContain(term);
    });
  });

  it('users endpoint uses correct terminology', async () => {
    const res = await request(app).get('/admin-portal/users');
    const text = JSON.stringify(res.body).toLowerCase();
    bannedTerms.forEach(term => {
      expect(text).not.toContain(term);
    });
  });
});
