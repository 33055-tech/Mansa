/**
 * MTI – Token Service
 *
 * Manages JWT lifecycle:
 * – Access token  (15 min, HttpOnly cookie)
 * – Refresh token (7 days, HttpOnly cookie, stored hash in Redis)
 * – Token revocation via Redis blacklist (instant on logout)
 * – Token rotation on refresh
 */

import jwt, { SignOptions, JwtPayload } from 'jsonwebtoken';
import crypto from 'crypto';
import { Response, Request } from 'express';
import { env } from '../config/env';
import { redisSessionClient } from '../config/redis';
import { logger } from '../config/logger';

// ── Payload shape ─────────────────────────────────────────────

export interface TokenPayload {
  sub: string;          // User UUID
  role: string;         // UserRole
  email: string;
  jti: string;          // JWT ID – used as blacklist key
  type: 'access' | 'refresh';
}

type TokenClaims = { sub: string; role: string; email: string; [key: string]: unknown };

const sanitizeTokenClaims = (payload: TokenClaims) => ({
  sub: payload.sub,
  role: payload.role,
  email: payload.email,
});

// ── Redis key prefixes ────────────────────────────────────────
const BLACKLIST_PREFIX = 'blacklist:';
const REFRESH_PREFIX   = 'refresh:';

// ── Cookie names ──────────────────────────────────────────────
export const COOKIE_ACCESS  = 'mti_access';
export const COOKIE_REFRESH = 'mti_refresh';

// ── Token Generation ──────────────────────────────────────────

/**
 * Generate a signed JWT access token.
 * Short-lived (15 min). Carries user identity and role.
 */
export const generateAccessToken = (payload: TokenClaims): string => {
  const jti = crypto.randomUUID();
  const options: SignOptions = {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as any,
    issuer: 'mti-platform',
    audience: 'mti-client',
  };

  // 1. Run your standard sanitation routine
  const claims = sanitizeTokenClaims(payload);
  
  // 2. Destructure the result to peel out and isolate 'passwordHash'
  const { passwordHash, ...safeClaims } = claims as any;

  // 3. Sign the clean, safe claims object instead
  return jwt.sign({ ...safeClaims, type: 'access', jti }, env.JWT_ACCESS_SECRET, options);
};

/**
 * Generate a signed JWT refresh token.
 * Long-lived (7 days). Stored hash in Redis for revocation.
 */
export const generateRefreshToken = (payload: TokenClaims): string => {
  const jti = crypto.randomUUID();
  const options: SignOptions = {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as any,
    issuer: 'mti-platform',
    audience: 'mti-client',
  };
  return jwt.sign({ ...sanitizeTokenClaims(payload), type: 'refresh', jti }, env.JWT_REFRESH_SECRET, options);
};

// ── Token Verification ────────────────────────────────────────

/**
 * Verify an access token and check it hasn't been blacklisted.
 * Returns null if invalid, expired, or revoked.
 */
export const verifyAccessToken = async (token: string): Promise<TokenPayload | null> => {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: 'mti-platform',
      audience: 'mti-client',
    }) as JwtPayload & TokenPayload;

    if (decoded.type !== 'access') return null;

    // Check blacklist
    const isRevoked = await redisSessionClient.get(`${BLACKLIST_PREFIX}${decoded.jti}`);
    if (isRevoked) {
      logger.warn({ jti: decoded.jti }, 'Attempted use of blacklisted access token');
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
};

/**
 * Verify a refresh token.
 * Returns null if invalid, expired, or revoked.
 */
export const verifyRefreshToken = async (token: string): Promise<TokenPayload | null> => {
  try {
    const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, {
      issuer: 'mti-platform',
      audience: 'mti-client',
    }) as JwtPayload & TokenPayload;

    if (decoded.type !== 'refresh') return null;

    // Verify the refresh token is still valid in Redis
    const storedHash = await redisSessionClient.get(`${REFRESH_PREFIX}${decoded.sub}`);
    if (!storedHash) return null;

    const tokenHash = hashToken(token);
    if (storedHash !== tokenHash) {
      logger.warn({ sub: decoded.sub }, 'Refresh token hash mismatch – possible token theft');
      // Revoke all tokens for this user (security measure)
      await revokeAllUserTokens(decoded.sub);
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
};

// ── Token Storage ─────────────────────────────────────────────

/**
 * Store refresh token hash in Redis.
 * Only one refresh token per user (single-session model).
 * TTL matches the token expiry.
 */
export const storeRefreshToken = async (
  userId: string,
  refreshToken: string,
  ttlSeconds: number = 7 * 24 * 3600,
): Promise<void> => {
  const hash = hashToken(refreshToken);
  await redisSessionClient.setex(`${REFRESH_PREFIX}${userId}`, ttlSeconds, hash);
};

// ── Token Revocation ──────────────────────────────────────────

/**
 * Blacklist an access token immediately (on logout).
 * TTL is set to the token's remaining lifetime so the key auto-expires.
 */
export const revokeAccessToken = async (
  token: string,
  payload: TokenPayload,
): Promise<void> => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const remainingTtl = ((payload as any).exp as number) - nowSeconds;

  if (remainingTtl > 0) {
    await redisSessionClient.setex(
      `${BLACKLIST_PREFIX}${payload.jti}`,
      remainingTtl,
      '1',
    );
  }

  logger.info({ userId: payload.sub, jti: payload.jti }, 'Access token blacklisted');
};

/**
 * Delete the stored refresh token (prevents reuse after logout).
 */
export const revokeRefreshToken = async (userId: string): Promise<void> => {
  await redisSessionClient.del(`${REFRESH_PREFIX}${userId}`);
  logger.info({ userId }, 'Refresh token revoked');
};

/**
 * Revoke ALL tokens for a user.
 * Used on password change, suspected compromise, or admin suspension.
 */
export const revokeAllUserTokens = async (userId: string): Promise<void> => {
  await redisSessionClient.del(`${REFRESH_PREFIX}${userId}`);
  logger.warn({ userId }, 'All tokens revoked for user');
};

// ── Cookie Helpers ────────────────────────────────────────────

const COOKIE_BASE = {
  httpOnly: true,                         // Not accessible via document.cookie
  secure: env.NODE_ENV === 'production',  // HTTPS only in production
  sameSite: 'strict' as const,            // CSRF protection
  path: '/',
};

/**
 * Set both JWT cookies on the response.
 * Access token: 15 min. Refresh token: 7 days.
 */
export const setAuthCookies = (
  res: Response,
  accessToken: string,
  refreshToken: string,
): void => {
  res.cookie(COOKIE_ACCESS, accessToken, {
    ...COOKIE_BASE,
    maxAge: 15 * 60 * 1000,         // 15 minutes in ms
  });

  res.cookie(COOKIE_REFRESH, refreshToken, {
    ...COOKIE_BASE,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
    path: '/api/auth',                // Refresh token only sent to auth endpoints
  });
};

/**
 * Clear both auth cookies (on logout).
 */
export const clearAuthCookies = (res: Response): void => {
  res.clearCookie(COOKIE_ACCESS, { ...COOKIE_BASE });
  res.clearCookie(COOKIE_REFRESH, { ...COOKIE_BASE, path: '/api/auth' });
};

/**
 * Extract access token from HttpOnly cookie on the request.
 */
export const extractAccessToken = (req: Request): string | null =>
  (req.cookies as Record<string, string>)[COOKIE_ACCESS] ?? null;

/**
 * Extract refresh token from HttpOnly cookie on the request.
 */
export const extractRefreshToken = (req: Request): string | null =>
  (req.cookies as Record<string, string>)[COOKIE_REFRESH] ?? null;

// ── Internal Helpers ──────────────────────────────────────────

/** SHA-256 hash a token for storage (never store raw tokens). */
const hashToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');
