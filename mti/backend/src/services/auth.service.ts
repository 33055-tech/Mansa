/**
 * MTI – Authentication Service
 *
 * Handles all auth business logic:
 * – Register (Retailer or Wholesaler)
 * – Login with optional 2FA
 * – Logout (token revocation)
 * – Token refresh
 * – Password change
 * – Password reset (30-min expiry)
 * – 2FA setup and verification
 */

import bcrypt from 'bcryptjs';
import { UserRole, UserStatus } from '@prisma/client';
import { prisma } from '../database/prisma/client';
import { UserActivity } from '../database/mongo/schemas/UserActivity.schema';
import { UserProfile } from '../database/mongo/schemas/UserProfile.schema';
import {
  generateAccessToken,
  generateRefreshToken,
  storeRefreshToken,
  revokeAccessToken,
  revokeRefreshToken,
  revokeAllUserTokens,
  verifyRefreshToken,
  TokenPayload,
} from './token.service';
import {
  generateTotpSecret,
  verifyTotpSetup,
  verifyTotpCode,
  encryptTotpSecret,
} from './twoFa.service';
import {
  generatePasswordResetToken,
  hashResetToken,
  sendPasswordReset,
  sendEmailVerification,
  sendTwoFaEnabled,
} from './email.service';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { logger } from '../config/logger';
import { cacheSet, cacheDel, CACHE_TTL } from '../config/redis';
import crypto from 'crypto';

// ── Types ─────────────────────────────────────────────────────

export interface RegisterInput {
  email: string;
  password: string;
  phoneNumber: string;
  fullName: string;
  businessName: string;
  county: string;
  role: 'RETAILER' | 'WHOLESALER';
}

export interface LoginInput {
  email: string;
  password: string;
  totpCode?: string;         // Required if 2FA is enabled
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface LoginResult {
  tokens?: AuthTokens;
  requiresTwoFa?: boolean;   // True when 2FA enabled but no code provided
  user: PublicUser;
}

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  businessName: string;
  role: string;
  status: string;
  county: string;
  mtiScore: number;
  twoFaEnabled: boolean;
  emailVerified: boolean;
}

// ── Helpers ───────────────────────────────────────────────────

const SALT_ROUNDS = 12;

const toPublicUser = (user: {
  id: string;
  email: string;
  fullName: string;
  businessName: string;
  role: UserRole;
  status: UserStatus;
  county: string;
  mtiScore: number;
  twoFaEnabled: boolean;
  emailVerified: boolean;
}): PublicUser => ({
  id: user.id,
  email: user.email,
  fullName: user.fullName,
  businessName: user.businessName,
  role: user.role,
  status: user.status,
  county: user.county,
  mtiScore: user.mtiScore,
  twoFaEnabled: user.twoFaEnabled,
  emailVerified: user.emailVerified,
});

// ── Register ──────────────────────────────────────────────────

export const registerUser = async (input: RegisterInput): Promise<PublicUser> => {
  // Check for existing email/phone
  const existing = await prisma.user.findFirst({
    where: {
      OR: [{ email: input.email }, { phoneNumber: input.phoneNumber }],
    },
    select: { email: true, phoneNumber: true },
  });

  if (existing) {
    const field = existing.email === input.email ? 'email' : 'phone number';
    throw new AppError(
      `An account with this ${field} already exists.`,
      409,
      ErrorCodes.CONFLICT,
    );
  }

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);
  const emailVerificationToken = crypto.randomBytes(32).toString('hex');

  // Create user + wallet in a single transaction
  const user = await prisma.$transaction(async (tx) => {
    const newUser = await tx.user.create({
      data: {
        email: input.email.toLowerCase().trim(),
        phoneNumber: input.phoneNumber.trim(),
        passwordHash,
        role: input.role as UserRole,
        status: UserStatus.PENDING_VERIFICATION,
        fullName: input.fullName.trim(),
        businessName: input.businessName.trim(),
        county: input.county,
        mtiScore: 50, // Base MTI score
      },
    });

    // Create wallet immediately
    await tx.wallet.create({
      data: {
        userId: newUser.id,
        balancePaisa: BigInt(0),
        currency: 'KES',
      },
    });

    // Create role-specific profile
    if (input.role === 'RETAILER') {
      await tx.retailerProfile.create({
        data: { userId: newUser.id },
      });
    } else {
      await tx.wholesalerProfile.create({
        data: { userId: newUser.id },
      });
    }

    // Audit log
    await tx.auditLog.create({
      data: {
        targetUserId: newUser.id,
        action: 'USER_REGISTERED',
        resourceType: 'User',
        resourceId: newUser.id,
        metadata: { role: input.role, county: input.county },
      },
    });

    return newUser;
  });

  // Create MongoDB documents (non-critical, run in parallel)
  await Promise.allSettled([
    UserActivity.create({
      userId: user.id,
      userRole: user.role,
    }),
    UserProfile.create({
      userId: user.id,
      userRole: user.role,
      onboardingSteps: [{ stepKey: 'ACCOUNT_CREATED', completedAt: new Date() }],
    }),
  ]);

  // Send verification email
  await sendEmailVerification(user.email, user.fullName, emailVerificationToken);

  logger.info({ userId: user.id, role: user.role }, 'New user registered');

  return toPublicUser(user);
};

// ── Login ─────────────────────────────────────────────────────

export const loginUser = async (
  input: LoginInput,
  ipAddress?: string,
  userAgent?: string,
): Promise<LoginResult> => {
  // Fetch user (include passwordHash only for this comparison)
  const user = await prisma.user.findUnique({
    where: { email: input.email.toLowerCase().trim() },
    select: {
      id: true, email: true, passwordHash: true, role: true, status: true,
      fullName: true, businessName: true, county: true, mtiScore: true,
      twoFaEnabled: true, twoFaSecret: true, emailVerified: true,
    },
  });

  // Constant-time comparison to prevent timing attacks
  const passwordMatch = user
    ? await bcrypt.compare(input.password, user.passwordHash)
    : await bcrypt.compare(input.password, '$2b$12$invalidhashpadding00000000000000000000');

  if (!user || !passwordMatch) {
    // Log failed attempt for monitoring
    if (user) {
      await prisma.auditLog.create({
        data: {
          targetUserId: user.id,
          action: 'USER_LOGIN_FAILED',
          ipAddress,
          userAgent,
          metadata: { reason: 'INVALID_PASSWORD' },
        },
      });
    }
    throw new AppError(
      'Invalid email or password.',
      401,
      ErrorCodes.INVALID_CREDENTIALS,
    );
  }

  // Account status checks
  if (user.status === UserStatus.SUSPENDED) {
    throw new AppError(
      'Your account has been suspended. Please contact support@mti.co.ke.',
      403,
      ErrorCodes.FORBIDDEN,
    );
  }

  if (user.status === UserStatus.DEACTIVATED) {
    throw new AppError(
      'Your account has been deactivated.',
      403,
      ErrorCodes.FORBIDDEN,
    );
  }

  // 2FA check
  if (user.twoFaEnabled) {
    if (!input.totpCode) {
      // Signal to client that 2FA code is required
      return {
        requiresTwoFa: true,
        user: toPublicUser(user),
      };
    }

    if (!user.twoFaSecret) {
      throw new AppError('2FA configuration error. Please contact support.', 500, ErrorCodes.INTERNAL_ERROR);
    }

    const codeValid = verifyTotpCode(user.twoFaSecret, input.totpCode);
    if (!codeValid) {
      await prisma.auditLog.create({
        data: {
          targetUserId: user.id,
          action: 'USER_LOGIN_FAILED',
          ipAddress,
          userAgent,
          metadata: { reason: 'INVALID_2FA_CODE' },
        },
      });
      throw new AppError('Invalid 2FA code. Please try again.', 401, ErrorCodes.TWO_FA_INVALID);
    }
  }

  // Issue tokens
  const tokenPayload = { sub: user.id, role: user.role, email: user.email };
  const accessToken  = generateAccessToken(tokenPayload);
  const refreshToken = generateRefreshToken(tokenPayload);

  // Store refresh token + update last login (parallel)
  await Promise.all([
    storeRefreshToken(user.id, refreshToken),
    prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    }),
    prisma.auditLog.create({
      data: {
        actorId: user.id,
        targetUserId: user.id,
        action: 'USER_LOGIN',
        ipAddress,
        userAgent,
      },
    }),
  ]);

  logger.info({ userId: user.id, role: user.role }, 'User logged in');

  return {
    tokens: { accessToken, refreshToken },
    user: toPublicUser(user),
  };
};

// ── Logout ────────────────────────────────────────────────────

export const logoutUser = async (
  userId: string,
  accessToken: string,
  payload: TokenPayload,
  ipAddress?: string,
): Promise<void> => {
  await Promise.all([
    revokeAccessToken(accessToken, payload),
    revokeRefreshToken(userId),
    cacheDel(`mti_score:${userId}`),
    prisma.auditLog.create({
      data: {
        actorId: userId,
        targetUserId: userId,
        action: 'USER_LOGOUT',
        ipAddress,
      },
    }),
  ]);

  logger.info({ userId }, 'User logged out');
};

// ── Token Refresh ─────────────────────────────────────────────

export const refreshUserTokens = async (refreshToken: string): Promise<AuthTokens> => {
  const payload = await verifyRefreshToken(refreshToken);

  if (!payload) {
    throw new AppError(
      'Invalid or expired session. Please log in again.',
      401,
      ErrorCodes.INVALID_TOKEN,
    );
  }

  // Verify user still exists and is active
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, role: true, email: true, status: true },
  });

  if (!user || user.status !== UserStatus.ACTIVE) {
    await revokeAllUserTokens(payload.sub);
    throw new AppError('Session invalid. Please log in again.', 401, ErrorCodes.UNAUTHORISED);
  }

  // Rotate tokens
  const newAccessToken  = generateAccessToken({ sub: user.id, role: user.role, email: user.email });
  const newRefreshToken = generateRefreshToken({ sub: user.id, role: user.role, email: user.email });

  await storeRefreshToken(user.id, newRefreshToken);

  return { accessToken: newAccessToken, refreshToken: newRefreshToken };
};

// ── Password Reset ────────────────────────────────────────────

export const requestPasswordReset = async (email: string): Promise<void> => {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
    select: { id: true, fullName: true, email: true },
  });

  // Always return success to prevent email enumeration
  if (!user) {
    logger.info({ email }, 'Password reset requested for non-existent email');
    return;
  }

  const { rawToken, hashedToken, expiresAt } = generatePasswordResetToken();

  await prisma.$transaction(async (tx) => {
    // Invalidate any existing reset tokens
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashedToken,
        expiresAt,
      },
    });

    await tx.auditLog.create({
      data: {
        targetUserId: user.id,
        action: 'PASSWORD_RESET_REQUESTED',
        metadata: { expiresAt },
      },
    });
  });

  await sendPasswordReset(user.email, user.fullName, rawToken);
  logger.info({ userId: user.id }, 'Password reset email sent');
};

export const resetPassword = async (rawToken: string, newPassword: string): Promise<void> => {
  const hashedToken = hashResetToken(rawToken);

  const resetRecord = await prisma.passwordResetToken.findFirst({
    where: {
      tokenHash: hashedToken,
      usedAt: null,
      expiresAt: { gt: new Date() }, // Must not be expired
    },
    include: { user: { select: { id: true, email: true } } },
  });

  if (!resetRecord) {
    throw new AppError(
      'This password reset link is invalid or has expired. Please request a new one.',
      400,
      ErrorCodes.INVALID_TOKEN,
    );
  }

  const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: resetRecord.userId },
      data: { passwordHash },
    });

    await tx.passwordResetToken.update({
      where: { id: resetRecord.id },
      data: { usedAt: new Date() },
    });

    await tx.auditLog.create({
      data: {
        targetUserId: resetRecord.userId,
        action: 'PASSWORD_RESET_COMPLETED',
      },
    });
  });

  // Revoke all existing tokens (force re-login)
  await revokeAllUserTokens(resetRecord.userId);

  logger.info({ userId: resetRecord.userId }, 'Password reset completed');
};

export const changePassword = async (
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, passwordHash: true },
  });

  if (!user) throw new AppError('User not found.', 404, ErrorCodes.NOT_FOUND);

  const passwordMatch = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!passwordMatch) {
    throw new AppError('Current password is incorrect.', 400, ErrorCodes.INVALID_CREDENTIALS);
  }

  const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
    await tx.auditLog.create({
      data: { actorId: userId, targetUserId: userId, action: 'PASSWORD_CHANGED' },
    });
  });

  await revokeAllUserTokens(userId);
  logger.info({ userId }, 'Password changed – all tokens revoked');
};

// ── 2FA Setup ─────────────────────────────────────────────────

export const initiate2faSetup = async (
  userId: string,
  userEmail: string,
): Promise<{ qrCodeDataUrl: string; manualEntryKey: string; secret: string }> => {
  const result = await generateTotpSecret(userEmail);
  // Cache the secret temporarily (5 min) until confirmed
  await cacheSet(`2fa_setup:${userId}`, result.secret, 300);
  return {
    qrCodeDataUrl: result.qrCodeDataUrl,
    manualEntryKey: result.manualEntryKey,
    secret: result.secret,
  };
};

export const confirm2faSetup = async (userId: string, totpCode: string): Promise<void> => {
  // Retrieve the cached secret
  const { cacheGet } = await import('../config/redis');
  const secret = await cacheGet<string>(`2fa_setup:${userId}`);

  if (!secret) {
    throw new AppError('2FA setup session expired. Please start again.', 400, ErrorCodes.INVALID_TOKEN);
  }

  const codeValid = verifyTotpSetup(secret, totpCode);
  if (!codeValid) {
    throw new AppError('Invalid OTP code. Please check your authenticator app and try again.', 400, ErrorCodes.TWO_FA_INVALID);
  }

  const encryptedSecret = encryptTotpSecret(secret);

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { id: userId },
      data: { twoFaEnabled: true, twoFaSecret: encryptedSecret },
      select: { email: true, fullName: true },
    });

    await tx.auditLog.create({
      data: { actorId: userId, targetUserId: userId, action: 'TWO_FA_ENABLED' },
    });

    await sendTwoFaEnabled(user.email, user.fullName);
  });

  await cacheDel(`2fa_setup:${userId}`);
  logger.info({ userId }, '2FA enabled');
};

export const disable2fa = async (userId: string, totpCode: string): Promise<void> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { twoFaEnabled: true, twoFaSecret: true, role: true },
  });

  if (!user?.twoFaEnabled || !user.twoFaSecret) {
    throw new AppError('2FA is not enabled on this account.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  // Super-admins cannot disable 2FA
  if (user.role === UserRole.SUPER_ADMIN) {
    throw new AppError('2FA cannot be disabled for administrator accounts.', 403, ErrorCodes.FORBIDDEN);
  }

  const codeValid = verifyTotpCode(user.twoFaSecret, totpCode);
  if (!codeValid) {
    throw new AppError('Invalid OTP code.', 400, ErrorCodes.TWO_FA_INVALID);
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { twoFaEnabled: false, twoFaSecret: null },
    });
    await tx.auditLog.create({
      data: { actorId: userId, targetUserId: userId, action: 'TWO_FA_DISABLED' },
    });
  });

  logger.info({ userId }, '2FA disabled');
};
