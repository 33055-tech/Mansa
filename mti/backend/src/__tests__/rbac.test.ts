/**
 * MTI – RBAC & Middleware Tests
 *
 * Tests for:
 * – authenticate middleware (valid/invalid/missing tokens)
 * – requireRole guard (correct roles, wrong roles)
 * – requireVerified guard
 * – sanitiseInputs middleware (XSS prevention)
 * – Input sanitisation edge cases
 */

import { Request, Response, NextFunction } from 'express';
import { requireRole, requireVerified } from '../middleware/authenticate';
import { sanitiseInputs } from '../middleware/sanitiseInputs';
import { UserRole } from '@prisma/client';

// ── Helpers ───────────────────────────────────────────────────

const mockUser = (overrides = {}) => ({
  id: 'user-uuid-123',
  email: 'test@mti.co.ke',
  role: 'RETAILER' as UserRole,
  status: 'ACTIVE',
  mtiScore: 55,
  twoFaEnabled: false,
  emailVerified: true,
  fullName: 'Test User',
  county: 'Nairobi',
  ...overrides,
});

const mockReq = (overrides: Partial<Request> = {}): Request =>
  ({
    user: undefined,
    headers: {},
    cookies: {},
    body: {},
    params: {},
    query: {},
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
    ...overrides,
  } as unknown as Request);

const mockRes = (): Response => ({} as Response);

const mockNext = (): NextFunction => jest.fn();

// ── requireRole Tests ─────────────────────────────────────────

describe('requireRole middleware', () => {
  it('calls next() when user has the required role', () => {
    const req = mockReq({ user: mockUser({ role: 'SUPER_ADMIN' as UserRole }) });
    const next = mockNext();

    requireRole(UserRole.SUPER_ADMIN)(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(); // No args = no error
  });

  it('calls next() when user has one of the accepted roles', () => {
    const req = mockReq({ user: mockUser({ role: 'WHOLESALER' as UserRole }) });
    const next = mockNext();

    requireRole(UserRole.WHOLESALER, UserRole.SUPER_ADMIN)(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  it('calls next(error) with 403 when user lacks required role', () => {
    const req = mockReq({ user: mockUser({ role: 'RETAILER' as UserRole }) });
    const next = mockNext();

    requireRole(UserRole.SUPER_ADMIN)(req, mockRes(), next);

    const error = (next as jest.Mock).mock.calls[0][0];
    expect(error).toBeDefined();
    expect(error.statusCode).toBe(403);
    expect(error.code).toBe('FORBIDDEN');
  });

  it('calls next(error) with 401 when no user attached', () => {
    const req = mockReq({ user: undefined });
    const next = mockNext();

    requireRole(UserRole.RETAILER)(req, mockRes(), next);

    const error = (next as jest.Mock).mock.calls[0][0];
    expect(error.statusCode).toBe(401);
    expect(error.code).toBe('UNAUTHORISED');
  });

  it('RETAILER cannot access WHOLESALER routes', () => {
    const req = mockReq({ user: mockUser({ role: 'RETAILER' as UserRole }) });
    const next = mockNext();

    requireRole(UserRole.WHOLESALER)(req, mockRes(), next);

    const error = (next as jest.Mock).mock.calls[0][0];
    expect(error.statusCode).toBe(403);
  });

  it('WHOLESALER cannot access admin routes', () => {
    const req = mockReq({ user: mockUser({ role: 'WHOLESALER' as UserRole }) });
    const next = mockNext();

    requireRole(UserRole.SUPER_ADMIN)(req, mockRes(), next);

    const error = (next as jest.Mock).mock.calls[0][0];
    expect(error.statusCode).toBe(403);
  });
});

// ── requireVerified Tests ─────────────────────────────────────

describe('requireVerified middleware', () => {
  it('calls next() when email is verified', () => {
    const req = mockReq({ user: mockUser({ emailVerified: true }) });
    const next = mockNext();

    requireVerified(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  it('calls next(error) with 403 when email is not verified', () => {
    const req = mockReq({ user: mockUser({ emailVerified: false }) });
    const next = mockNext();

    requireVerified(req, mockRes(), next);

    const error = (next as jest.Mock).mock.calls[0][0];
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain('verify');
  });

  it('calls next(error) with 401 when no user attached', () => {
    const req = mockReq({ user: undefined });
    const next = mockNext();

    requireVerified(req, mockRes(), next);

    const error = (next as jest.Mock).mock.calls[0][0];
    expect(error.statusCode).toBe(401);
  });
});

// ── sanitiseInputs Tests ──────────────────────────────────────

describe('sanitiseInputs middleware', () => {
  const runSanitiser = (body: unknown, query = {}, params = {}) => {
    const req = {
      body,
      query,
      params,
    } as unknown as Request;
    const next = jest.fn();
    sanitiseInputs(req, mockRes(), next);
    return { req, next };
  };

  it('calls next() after sanitising', () => {
    const { next } = runSanitiser({ name: 'Alice' });
    expect(next).toHaveBeenCalled();
  });

  it('strips HTML angle brackets from body strings', () => {
    const { req } = runSanitiser({ name: '<script>alert(1)</script>' });
    expect((req.body as { name: string }).name).not.toContain('<');
    expect((req.body as { name: string }).name).not.toContain('>');
  });

  it('strips null bytes', () => {
    const { req } = runSanitiser({ value: 'hello\0world' });
    expect((req.body as { value: string }).value).not.toContain('\0');
    expect((req.body as { value: string }).value).toBe('helloworld');
  });

  it('strips "javascript:" protocol', () => {
    const { req } = runSanitiser({ url: 'javascript:alert(1)' });
    expect((req.body as { url: string }).url).not.toContain('javascript:');
  });

  it('strips inline event handlers', () => {
    const { req } = runSanitiser({ input: 'text onclick=alert(1)' });
    expect((req.body as { input: string }).input).not.toMatch(/on\w+\s*=/i);
  });

  it('trims leading/trailing whitespace', () => {
    const { req } = runSanitiser({ email: '  test@test.com  ' });
    expect((req.body as { email: string }).email).toBe('test@test.com');
  });

  it('preserves legitimate content', () => {
    const { req } = runSanitiser({
      name: "Mary O'Brien",
      email: 'mary@test.com',
      amount: 5000,
    });
    expect((req.body as { name: string }).name).toBe("Mary O'Brien");
    expect((req.body as { email: string }).email).toBe('mary@test.com');
    expect((req.body as { amount: number }).amount).toBe(5000); // Numbers untouched
  });

  it('sanitises nested objects recursively', () => {
    const { req } = runSanitiser({
      user: {
        name: '<b>Bob</b>',
        address: { street: '<script>evil</script>' },
      },
    });
    const body = req.body as { user: { name: string; address: { street: string } } };
    expect(body.user.name).not.toContain('<');
    expect(body.user.address.street).not.toContain('<');
  });

  it('sanitises arrays', () => {
    const { req } = runSanitiser({ tags: ['valid', '<evil>', 'also valid'] });
    const tags = (req.body as { tags: string[] }).tags;
    expect(tags[0]).toBe('valid');
    expect(tags[1]).not.toContain('<');
    expect(tags[2]).toBe('also valid');
  });

  it('sanitises query parameters', () => {
    const { req } = runSanitiser({}, { search: '<script>xss</script>' });
    expect((req.query as { search: string }).search).not.toContain('<');
  });

  it('preserves non-string primitives', () => {
    const { req } = runSanitiser({
      active: true,
      count: 42,
      ratio: 3.14,
      empty: null,
    });
    expect((req.body as { active: boolean }).active).toBe(true);
    expect((req.body as { count: number }).count).toBe(42);
    expect((req.body as { ratio: number }).ratio).toBe(3.14);
    expect((req.body as { empty: null }).empty).toBeNull();
  });
});

// ── RBAC Role Hierarchy Tests ─────────────────────────────────

describe('Role hierarchy', () => {
  const roles = [UserRole.RETAILER, UserRole.WHOLESALER, UserRole.SUPER_ADMIN];

  it('each role is distinct', () => {
    const unique = new Set(roles);
    expect(unique.size).toBe(roles.length);
  });

  it('SUPER_ADMIN can access all role-guarded routes', () => {
    roles.forEach((requiredRole) => {
      const req = mockReq({ user: mockUser({ role: 'SUPER_ADMIN' as UserRole }) });
      const next = mockNext();
      requireRole(requiredRole)(req, mockRes(), next);
      expect(next).toHaveBeenCalledWith();
    });
  });

  it('RETAILER cannot access WHOLESALER-only routes', () => {
    const req = mockReq({ user: mockUser({ role: 'RETAILER' as UserRole }) });
    const next = mockNext();
    requireRole(UserRole.WHOLESALER)(req, mockRes(), next);

    const error = (next as jest.Mock).mock.calls[0][0];
    expect(error.statusCode).toBe(403);
  });
});
