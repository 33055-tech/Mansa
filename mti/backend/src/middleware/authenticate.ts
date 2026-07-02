/**
 * MTI – Auth & RBAC Middleware
 *
 * authenticate      – Verifies JWT from HttpOnly cookie; attaches user to req
 * requireRole       – Role-based access control guard
 * requireVerified   – Ensures email is verified before sensitive actions
 * optionalAuth      – Attaches user if token present, doesn't fail if absent
 */

import { Request, Response, NextFunction } from 'express';
import { prisma } from '../database/prisma/client';
import { verifyAccessToken, extractAccessToken, TokenPayload } from '../services/token.service';
import { AppError, ErrorCodes } from './errorHandler';
import { cacheGet, cacheSet } from '../config/redis';
import { UserRole } from '@prisma/client';

// ── Request Augmentation ──────────────────────────────────────

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      tokenPayload?: TokenPayload;
      rawAccessToken?: string;
    }
  }
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  status: string;
  mtiScore: number;
  twoFaEnabled: boolean;
  emailVerified: boolean;
  fullName: string;
  county: string;
}

// ── Cache helper for authenticated user ──────────────────────
const USER_CACHE_TTL = 60; // 1 minute

const getCachedUser = async (userId: string): Promise<AuthenticatedUser | null> =>
  cacheGet<AuthenticatedUser>(`auth_user:${userId}`);

const setCachedUser = async (user: AuthenticatedUser): Promise<void> =>
  cacheSet<AuthenticatedUser>(`auth_user:${user.id}`, user, USER_CACHE_TTL);

// ── Middleware ────────────────────────────────────────────────

/**
 * Verify JWT access token from HttpOnly cookie.
 * Attaches `req.user` and `req.tokenPayload` on success.
 * Returns 401 if token is missing, invalid, or blacklisted.
 */
export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const token = extractAccessToken(req);

    if (!token) {
      throw new AppError(
        'Authentication required. Please log in.',
        401,
        ErrorCodes.UNAUTHORISED,
      );
    }

    const payload = await verifyAccessToken(token);

    if (!payload) {
      throw new AppError(
        'Your session has expired. Please log in again.',
        401,
        ErrorCodes.TOKEN_EXPIRED,
      );
    }

    // Try cache first to avoid DB hit on every request
    let user = await getCachedUser(payload.sub);

    if (!user) {
      const dbUser = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          email: true,
          role: true,
          status: true,
          mtiScore: true,
          twoFaEnabled: true,
          emailVerified: true,
          fullName: true,
          county: true,
        },
      });

      if (!dbUser) {
        throw new AppError('Account not found.', 401, ErrorCodes.UNAUTHORISED);
      }

      if (dbUser.status === 'SUSPENDED' || dbUser.status === 'DEACTIVATED') {
        throw new AppError(
          'Your account is no longer active. Please contact support.',
          403,
          ErrorCodes.FORBIDDEN,
        );
      }

      user = dbUser as AuthenticatedUser;
      await setCachedUser(user);
    }

    req.user = user;
    req.tokenPayload = payload;
    req.rawAccessToken = token;

    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Optional authentication – attaches user if valid token present,
 * but does not reject the request if absent.
 * Used for public endpoints that show richer data when authenticated.
 */
export const optionalAuth = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const token = extractAccessToken(req);
    if (!token) return next();

    const payload = await verifyAccessToken(token);
    if (!payload) return next();

    let user = await getCachedUser(payload.sub);
    if (!user) {
      const dbUser = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true, email: true, role: true, status: true,
          mtiScore: true, twoFaEnabled: true, emailVerified: true,
          fullName: true, county: true,
        },
      });
      if (dbUser) {
        user = dbUser as AuthenticatedUser;
        await setCachedUser(user);
      }
    }

    if (user) {
      req.user = user;
      req.tokenPayload = payload;
      req.rawAccessToken = token;
    }

    next();
  } catch {
    // Silent fail – optional auth never blocks the request
    next();
  }
};

/**
 * Role-based access control guard.
 * Usage: requireRole('SUPER_ADMIN') or requireRole('WHOLESALER', 'SUPER_ADMIN')
 */
export const requireRole = (...roles: UserRole[]) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401, ErrorCodes.UNAUTHORISED));
    }

    // SUPER_ADMIN can access all role-protected routes.
    if (req.user.role !== UserRole.SUPER_ADMIN && !roles.includes(req.user.role as UserRole)) {
      return next(
        new AppError(
          `Access denied. Required role: ${roles.join(' or ')}.`,
          403,
          ErrorCodes.FORBIDDEN,
        ),
      );
    }

    next();
  };

/**
 * Ensure email is verified before allowing sensitive actions.
 */
export const requireVerified = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.user) {
    return next(new AppError('Authentication required.', 401, ErrorCodes.UNAUTHORISED));
  }

  if (!req.user.emailVerified) {
    return next(
      new AppError(
        'Please verify your email address before accessing this feature.',
        403,
        ErrorCodes.FORBIDDEN,
      ),
    );
  }

  next();
};

/**
 * Convenience: authenticate + requireRole combined.
 */
export const authenticateAs = (...roles: UserRole[]) =>
  [authenticate, requireRole(...roles)];
