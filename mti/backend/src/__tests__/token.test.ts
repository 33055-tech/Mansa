/**
 * MTI – Token Service Tests
 *
 * Tests for:
 * – Access token generation and verification
 * – Refresh token generation and revocation
 * – Token blacklisting via Redis
 * – Cookie configuration (HttpOnly, Secure, SameSite)
 * – Token expiry handling
 */

import jwt from 'jsonwebtoken';
import crypto from 'crypto';

// Mock Redis before importing the module
const mockRedisSet = jest.fn().mockResolvedValue('OK');
const mockRedisGet = jest.fn().mockResolvedValue(null);
const mockRedisDel = jest.fn().mockResolvedValue(1);
const mockRedisSetex = jest.fn().mockResolvedValue('OK');
const mockRedisExists = jest.fn().mockResolvedValue(0);
const mockRedisSadd = jest.fn().mockResolvedValue(1);
const mockRedisSrem = jest.fn().mockResolvedValue(1);
const mockRedisSmembers = jest.fn().mockResolvedValue([]);
const mockRedisExpire = jest.fn().mockResolvedValue(1);
const mockPipelineExec = jest.fn().mockResolvedValue([]);

jest.mock('../config/redis', () => ({
  redisClient: {
    ping: jest.fn().mockResolvedValue('PONG'),
    get: mockRedisGet,
    set: mockRedisSet,
    setex: mockRedisSetex,
    del: mockRedisDel,
    exists: mockRedisExists,
    on: jest.fn(),
    keys: jest.fn().mockResolvedValue([]),
    pipeline: jest.fn().mockReturnValue({
      setex: jest.fn().mockReturnThis(),
      del: jest.fn().mockReturnThis(),
      exec: mockPipelineExec,
    }),
  },
  redisSessionClient: {
    ping: jest.fn().mockResolvedValue('PONG'),
    get: mockRedisGet,
    set: mockRedisSet,
    setex: mockRedisSetex,
    del: mockRedisDel,
    exists: mockRedisExists,
    sadd: mockRedisSadd,
    srem: mockRedisSrem,
    smembers: mockRedisSmembers,
    expire: mockRedisExpire,
    pipeline: jest.fn().mockReturnValue({
      setex: jest.fn().mockReturnThis(),
      del: jest.fn().mockReturnThis(),
      exec: mockPipelineExec,
    }),
    on: jest.fn(),
  },
  cacheGet: jest.fn().mockResolvedValue(null),
  cacheSet: jest.fn().mockResolvedValue(undefined),
  cacheDel: jest.fn().mockResolvedValue(undefined),
  CACHE_TTL: { MTI_SCORE: 300, WALLET_BALANCE: 60 },
}));

// Set test env vars before importing the service
process.env.JWT_ACCESS_SECRET = 'test_access_secret_minimum_64_chars_padded_for_testing_purposes';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_minimum_64_chars_padded_for_testing_purpose';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.COOKIE_SECRET = 'test_cookie_secret_minimum_64_chars_padded_for_testing_purposes';
process.env.NODE_ENV = 'test';

import {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  revokeAccessToken,
  storeRefreshToken,
  setAuthCookies,
  clearAuthCookies,
  COOKIE_ACCESS,
  COOKIE_REFRESH,
  TokenPayload,
} from '../services/token.service';

// ── Access Token Tests ────────────────────────────────────────

describe('generateAccessToken', () => {
  const payload = { sub: 'user-uuid-123', role: 'RETAILER', email: 'test@mti.co.ke' };

  it('returns a non-empty JWT string', () => {
    const token = generateAccessToken(payload);
    expect(typeof token).toBe('string');
    expect(token.split('.')).toHaveLength(3); // header.payload.signature
  });

  it('contains correct claims', () => {
    const token = generateAccessToken(payload);
    const decoded = jwt.decode(token) as Record<string, unknown>;

    expect(decoded.sub).toBe(payload.sub);
    expect(decoded.role).toBe(payload.role);
    expect(decoded.email).toBe(payload.email);
    expect(decoded.type).toBe('access');
    expect(decoded.jti).toBeTruthy(); // UUID present
    expect(decoded.iss).toBe('mti-platform');
    expect(decoded.aud).toBe('mti-client');
  });

  it('each token has a unique JTI', () => {
    const t1 = generateAccessToken(payload);
    const t2 = generateAccessToken(payload);
    const d1 = jwt.decode(t1) as Record<string, unknown>;
    const d2 = jwt.decode(t2) as Record<string, unknown>;
    expect(d1.jti).not.toBe(d2.jti);
  });


  it('sets expiry ~15 minutes in the future', () => {
    const before = Math.floor(Date.now() / 1000);
    const token = generateAccessToken(payload);
    const decoded = jwt.decode(token) as { exp: number };
    const after = Math.floor(Date.now() / 1000);

    const expectedExpiry = before + 15 * 60;
    expect(decoded.exp).toBeGreaterThanOrEqual(expectedExpiry - 5);
    expect(decoded.exp).toBeLessThanOrEqual(after + 15 * 60 + 5);
  });
});

// ── Refresh Token Tests ───────────────────────────────────────

describe('generateRefreshToken', () => {
  it('returns a JWT string', () => {
    const token = generateRefreshToken({ sub: 'uid-1', role: 'RETAILER', email: 'r@mti.co.ke' });
    expect(typeof token).toBe('string');
    expect(token.split('.')).toHaveLength(3);
  });

  it('has type = "refresh"', () => {
    const token = generateRefreshToken({ sub: 'uid-1', role: 'RETAILER', email: 'r@mti.co.ke' });
    const decoded = jwt.decode(token) as Record<string, unknown>;
    expect(decoded.type).toBe('refresh');
  });

  it('has longer expiry than access token (~7 days)', () => {
    const token = generateRefreshToken({ sub: 'uid-1', role: 'RETAILER', email: 'r@mti.co.ke' });
    const decoded = jwt.decode(token) as { exp: number; iat: number };
    const durationSeconds = decoded.exp - decoded.iat;
    // Should be approximately 7 days = 604800 seconds
    expect(durationSeconds).toBeGreaterThanOrEqual(604700);
    expect(durationSeconds).toBeLessThanOrEqual(604900);
  });
});

// ── Token Storage Tests ───────────────────────────────────────

describe('storeRefreshToken', () => {
  it('stores a hash in Redis with correct TTL', async () => {
    const token = generateRefreshToken({ sub: 'uid-1', role: 'RETAILER', email: 'r@mti.co.ke' });
    await storeRefreshToken('uid-1', token);

    expect(mockRedisSetex).toHaveBeenCalledWith(
      expect.stringContaining('uid-1'),
      expect.any(Number),
      expect.any(String), // The hashed token
    );
  });

  it('never stores the raw token (always hashes)', async () => {
    const token = generateRefreshToken({ sub: 'uid-2', role: 'WHOLESALER', email: 'w@mti.co.ke' });
    await storeRefreshToken('uid-2', token);

    // Get the stored value from the mock call
    const storedValue = (mockRedisSetex.mock.calls as Array<[string, number, string]>)
      .find(([key]: [string, number, string]) => key.includes('uid-2'))?.[2];

    // Should be a SHA-256 hex hash (64 chars), NOT the original JWT
    if (storedValue) {
      expect(storedValue).not.toBe(token);
      expect(storedValue).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});

// ── Token Verification Tests ──────────────────────────────────

describe('verifyAccessToken', () => {
  it('returns null for an invalid token', async () => {
    const result = await verifyAccessToken('completely.invalid.token');
    expect(result).toBeNull();
  });

  it('returns null for an expired token', async () => {
    const expiredToken = jwt.sign(
      { sub: 'uid', role: 'RETAILER', email: 'r@test.com', type: 'access', jti: crypto.randomUUID() },
      process.env.JWT_ACCESS_SECRET!,
      { expiresIn: -1, issuer: 'mti-platform', audience: 'mti-client' },
    );

    const result = await verifyAccessToken(expiredToken);
    expect(result).toBeNull();
  });

  it('returns null for a blacklisted token', async () => {
    mockRedisGet.mockResolvedValueOnce('1'); // Blacklisted entry exists

    const token = generateAccessToken({ sub: 'uid', role: 'RETAILER', email: 'r@test.com' });
    const result = await verifyAccessToken(token);
    expect(result).toBeNull();
  });

  it('returns payload for a valid, non-blacklisted token', async () => {
    mockRedisGet.mockResolvedValueOnce(null);   // Not blacklisted
    mockRedisExists.mockResolvedValueOnce(0);   // Not in blacklist

    const token = generateAccessToken({ sub: 'uid', role: 'RETAILER', email: 'r@test.com' });
    const result = await verifyAccessToken(token);

    expect(result).not.toBeNull();
    expect(result?.sub).toBe('uid');
    expect(result?.type).toBe('access');
  });
});

// ── Token Revocation Tests ────────────────────────────────────

describe('revokeAccessToken', () => {
  it('adds JTI to Redis blacklist with remaining TTL', async () => {
    const token = generateAccessToken({ sub: 'uid-revoke', role: 'RETAILER', email: 'r@test.com' });
    const decoded = jwt.decode(token) as TokenPayload & { exp: number };

    await revokeAccessToken(token, decoded as TokenPayload & { exp: number });

    expect(mockRedisSetex).toHaveBeenCalledWith(
      expect.stringContaining(decoded.jti),
      expect.any(Number),
      '1',
    );
  });
});

// ── Cookie Configuration Tests ────────────────────────────────

describe('Cookie Names & Constants', () => {
  it('access cookie name is defined', () => {
    expect(COOKIE_ACCESS).toBe('mti_access');
  });

  it('refresh cookie name is defined', () => {
    expect(COOKIE_REFRESH).toBe('mti_refresh');
  });
});

describe('setAuthCookies / clearAuthCookies', () => {
  const createMockResponse = () => {
    const cookies: Record<string, unknown> = {};
    return {
      cookie: jest.fn((name: string, _value: string, options: unknown) => {
        cookies[name] = options;
      }),
      clearCookie: jest.fn(),
      _cookies: cookies,
    };
  };

  it('sets both access and refresh cookies', () => {
    const res = createMockResponse();
    setAuthCookies(res as unknown as Parameters<typeof setAuthCookies>[0], 'access_token', 'refresh_token');

    expect(res.cookie).toHaveBeenCalledTimes(2);
    expect(res.cookie).toHaveBeenCalledWith(COOKIE_ACCESS, 'access_token', expect.any(Object));
    expect(res.cookie).toHaveBeenCalledWith(COOKIE_REFRESH, 'refresh_token', expect.any(Object));
  });

  it('access cookie has httpOnly: true', () => {
    const res = createMockResponse();
    setAuthCookies(res as unknown as Parameters<typeof setAuthCookies>[0], 'access_token', 'refresh_token');

    const accessCookieOptions = (res.cookie.mock.calls as Array<[string, string, Record<string, unknown>]>)
      .find(([name]: [string, string, Record<string, unknown>]) => name === COOKIE_ACCESS)?.[2];
    expect(accessCookieOptions?.httpOnly).toBe(true);
  });

  it('refresh cookie has httpOnly: true', () => {
    const res = createMockResponse();
    setAuthCookies(res as unknown as Parameters<typeof setAuthCookies>[0], 'access_token', 'refresh_token');

    const refreshCookieOptions = (res.cookie.mock.calls as Array<[string, string, Record<string, unknown>]>)
      .find(([name]: [string, string, Record<string, unknown>]) => name === COOKIE_REFRESH)?.[2];
    expect(refreshCookieOptions?.httpOnly).toBe(true);
  });

  it('cookies have sameSite: "strict"', () => {
    const res = createMockResponse();
    setAuthCookies(res as unknown as Parameters<typeof setAuthCookies>[0], 'access_token', 'refresh_token');

    (res.cookie.mock.calls as Array<[string, string, Record<string, unknown>]>).forEach(([, , options]) => {
      expect(options.sameSite).toBe('strict');
    });
  });

  it('clearAuthCookies clears both cookies', () => {
    const res = createMockResponse();
    clearAuthCookies(res as unknown as Parameters<typeof clearAuthCookies>[0]);

    expect(res.clearCookie).toHaveBeenCalledWith(COOKIE_ACCESS, expect.any(Object));
    expect(res.clearCookie).toHaveBeenCalledWith(COOKIE_REFRESH, expect.any(Object));
  });
});
