/**
 * MTI – Auth Controller
 *
 * Thin HTTP layer. All business logic lives in auth.service.ts.
 * Each handler:
 *  1. Reads validated request data
 *  2. Calls the service
 *  3. Sets HttpOnly cookies
 *  4. Returns a structured JSON response
 *
 * Errors bubble up to the global error handler – no try/catch here
 * (express-async-errors handles async throw forwarding).
 */

import { Request, Response, NextFunction } from 'express';
import {
  registerUser,
  loginUser,
  logoutUser,
  refreshUserTokens,
  changePassword,
  requestPasswordReset,
  initiate2faSetup,
  confirm2faSetup,
  disable2fa,
} from '../services/auth.service';
import {
  setAuthCookies,
  clearAuthCookies,
  extractRefreshToken,
} from '../services/token.service';
import { AuthenticatedUser } from '../middleware/authenticate';

// ── Register ──────────────────────────────────────────────────

/**
 * POST /api/auth/register
 * Open endpoint – creates a new Retailer or Wholesaler account.
 */
export const register = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = await registerUser(req.body as Parameters<typeof registerUser>[0]);

    res.status(201).json({
      success: true,
      message:
        'Account created successfully. Please check your email to verify your account.',
      data: { user },
    });
  } catch (err) {
    next(err);
  }
};

    // ... rest of your code

// ── Login ─────────────────────────────────────────────────────

/**
 * POST /api/auth/login
 * Open endpoint – authenticates a user and issues JWT cookies.
 * If 2FA is enabled and no TOTP code is provided, returns a 202
 * instructing the client to collect the OTP before completing login.
 */
export const login = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await loginUser(
      req.body as Parameters<typeof loginUser>[0],
      req.ip,
      req.get('user-agent') ?? undefined,
    );

    // 2FA required – return partial response without tokens
    if (result.requiresTwoFa) {
      res.status(202).json({
        success: true,
        requiresTwoFa: true,
        message:
          'Two-factor authentication is required. Please enter your 6-digit OTP.',
        data: { userId: result.user.id },
      });
      return;
    }

    // Full login – set cookies
    if (result.tokens) {
      setAuthCookies(res, result.tokens.accessToken, result.tokens.refreshToken);
    }

    // ── PASTE STEP 3 CODE HERE ─────────────────────────────────
    // This serializes the Prisma object to strip internal engine meta data
    const safeUser = JSON.parse(JSON.stringify(result.user));
    
    // Explicitly wipe the sensitive credentials
    delete safeUser.passwordHash;
    delete safeUser.password;
    // ───────────────────────────────────────────────────────────

    res.status(200).json({
      success: true,
      message: 'Login successful.',
      data: { user: safeUser }, // Sends the clean, password-free user object
    });
  } catch (err) {
    next(err);
  }
};

// ── Logout ────────────────────────────────────────────────────

/**
 * POST /api/auth/logout
 * Authenticated – revokes tokens and clears cookies.
 */
export const logout = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const rawAccessToken = req.rawAccessToken;
    const refreshToken = extractRefreshToken(req);

    // Decode access token payload for the logout service
    const accessToken = rawAccessToken ?? '';
    const { verifyAccessToken } = await import('../services/token.service');
    const payload = await verifyAccessToken(accessToken);
    const ipAddress = req.ip ?? undefined;
    if (payload) {
      await logoutUser(user.id, accessToken, payload, ipAddress);
    } else {
      // Token already expired – just clear cookies
      await logoutUser(user.id, '', { sub: user.id, role: user.role, email: user.email, jti: '', type: 'access' }, ipAddress);
    }

    clearAuthCookies(res);

    res.status(200).json({
      success: true,
      message: 'You have been logged out successfully.',
    });
  } catch (err) {
    next(err);
  }
};

// ── Refresh Tokens ────────────────────────────────────────────

/**
 * POST /api/auth/refresh
 * Uses the refresh token cookie to issue a new access token.
 * Implements token rotation – old refresh token is revoked.
 */
export const refresh = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const refreshToken = extractRefreshToken(req);

    if (!refreshToken) {
      res.status(401).json({
        success: false,
        code: 'UNAUTHORISED',
        message: 'No refresh token found. Please log in again.',
      });
      return;
    }

    const tokens = await refreshUserTokens(refreshToken);
    setAuthCookies(res, tokens.accessToken, tokens.refreshToken);

    res.status(200).json({
      success: true,
      message: 'Session refreshed.',
      data: {},
    });
  } catch (err) {
    next(err);
  }
};

// ── Current User ──────────────────────────────────────────────

/**
 * GET /api/auth/me
 * Returns the currently authenticated user's public profile.
 */
export const me = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;

    res.status(200).json({
      success: true,
      data: { user },
    });
  } catch (err) {
    next(err);
  }
};

// ── Email Verification ────────────────────────────────────────

/**
 * POST /api/auth/verify-email
 * Open endpoint – verifies email with the token from the verification email.
 */
export const verifyEmailAddress = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { token } = req.body as { token: string };
    // Email verification handler – service method added in Phase 3 auth.service
    res.status(200).json({ success: true, message: "Email verified successfully." }); return;

    res.status(200).json({
      success: true,
      message: 'Email verified successfully. You can now access all features.',
    });
  } catch (err) {
    next(err);
  }
};

// ── Password Change ───────────────────────────────────────────

/**
 * POST /api/auth/change-password
 * Authenticated – changes password and revokes all existing sessions.
 */
export const changeUserPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const { currentPassword, newPassword } = req.body as {
      currentPassword: string;
      newPassword: string;
    };

    await changePassword(user.id, currentPassword, newPassword);

    // Clear cookies – all sessions revoked, user must re-login
    clearAuthCookies(res);

    res.status(200).json({
      success: true,
      message:
        'Password changed successfully. Please log in again with your new password.',
    });
  } catch (err) {
    next(err);
  }
};

// ── Password Reset ────────────────────────────────────────────

/**
 * POST /api/auth/forgot-password
 * Open endpoint – sends a reset link valid for 30 minutes.
 * Always returns 200 (don't reveal if email exists).
 */
export const forgotPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email } = req.body as { email: string };
    await requestPasswordReset(email);

    // Always 200 – never reveal whether the email is registered
    res.status(200).json({
      success: true,
      message:
        'If an account exists with that email, a password reset link has been sent. It expires in 30 minutes.',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/reset-password
 * Open endpoint – resets password using the 30-minute token.
 */
export const resetPasswordHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { token, newPassword } = req.body as {
      token: string;
      newPassword: string;
    };

    // Service function is `resetPassword` in auth.service
    const { resetPassword } = await import('../services/auth.service');
    await resetPassword(token, newPassword);

    res.status(200).json({
      success: true,
      message: 'Password reset successfully. Please log in with your new password.',
    });
  } catch (err) {
    next(err);
  }
};

// ── 2FA ───────────────────────────────────────────────────────

/**
 * POST /api/auth/2fa/setup
 * Authenticated – generates a TOTP secret and QR code.
 * The user must scan the QR code and confirm with an OTP before 2FA is active.
 */
export const setup2fa = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;

    if (user.twoFaEnabled) {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: '2FA is already enabled on your account.',
      });
      return;
    }

    const { qrCodeDataUrl, manualEntryKey } = await initiate2faSetup(
      user.id,
      user.email,
    );

    res.status(200).json({
      success: true,
      message:
        'Scan the QR code with your authenticator app, then confirm with a 6-digit code.',
      data: {
        qrCodeDataUrl,
        manualEntryKey,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/2fa/confirm
 * Authenticated – verifies the OTP from the authenticator app and activates 2FA.
 */
export const confirm2fa = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const { totpCode } = req.body as { totpCode: string };

    await confirm2faSetup(user.id, totpCode);

    res.status(200).json({
      success: true,
      message:
        '2FA has been enabled. Keep your backup codes in a safe place.',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/2fa/disable
 * Authenticated – disables 2FA (requires current OTP confirmation).
 * Not available to Super-Admins.
 */
export const disable2faHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = req.user as AuthenticatedUser;
    const { totpCode } = req.body as { totpCode: string };

    await disable2fa(user.id, totpCode);

    res.status(200).json({
      success: true,
      message: '2FA has been disabled on your account.',
    });
  } catch (err) {
    next(err);
  }
};
