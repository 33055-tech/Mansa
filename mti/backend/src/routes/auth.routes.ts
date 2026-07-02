/**
 * MTI – Auth Routes
 *
 * All endpoints are under /api/auth
 *
 * Public (no auth required):
 *   POST /register
 *   POST /login
 *   POST /refresh
 *   POST /verify-email
 *   POST /forgot-password
 *   POST /reset-password
 *
 * Protected (JWT required):
 *   POST /logout
 *   GET  /me
 *   POST /change-password
 *   POST /2fa/setup
 *   POST /2fa/confirm
 *   POST /2fa/disable
 */

import { Router } from 'express';
import {
  register,
  login,
  logout,
  refresh,
  me,
  verifyEmailAddress,
  changeUserPassword,
  forgotPassword,
  resetPasswordHandler,
  setup2fa,
  confirm2fa,
  disable2faHandler,
} from '../controllers/auth.controller';
import { authenticate } from '../middleware/authenticate';
import { authRateLimiter } from '../middleware/rateLimiter';
import {
  validateRegister,
  validateLogin,
  validatePasswordResetRequest,
  validatePasswordReset,
  validateChangePassword,
  validateTotpCode,
  handleValidationErrors,
} from '../middleware/validate';

export const authRouter = Router();

// ── Stricter rate limiting on all auth endpoints ───────────────
authRouter.use(authRateLimiter);

// ── Public Endpoints ──────────────────────────────────────────

/**
 * Register a new Retailer or Wholesaler account.
 * Creates user + wallet + role profile + MongoDB docs in one transaction.
 */
authRouter.post(
  '/register',
  validateRegister,
  handleValidationErrors,
  register,
);

/**
 * Login with email + password.
 * If 2FA enabled: returns 202 asking for OTP.
 * If 2FA disabled: returns 200 with JWT cookies set.
 */
authRouter.post(
  '/login',
  validateLogin,
  handleValidationErrors,
  login,
);

/**
 * Rotate tokens using the refresh token cookie.
 * Old refresh token is immediately revoked (rotation).
 */
authRouter.post('/refresh', refresh);

/**
 * Verify email address using the token from the verification email.
 */
authRouter.post(
  '/verify-email',
  [
    // Basic token presence validation inline
  ],
  verifyEmailAddress,
);

/**
 * Request a password reset email.
 * Token expires in exactly 30 minutes.
 * Always returns 200 (don't reveal if email exists).
 */
authRouter.post(
  '/forgot-password',
  validatePasswordResetRequest,
  handleValidationErrors,
  forgotPassword,
);

/**
 * Complete a password reset using the 30-minute token.
 */
authRouter.post(
  '/reset-password',
  validatePasswordReset,
  handleValidationErrors,
  resetPasswordHandler,
);

// ── Protected Endpoints (JWT required) ────────────────────────

/**
 * Logout: revokes access + refresh tokens, clears cookies.
 */
authRouter.post('/logout', authenticate, logout);

/**
 * Get the current authenticated user's profile.
 */
authRouter.get('/me', authenticate, me);

/**
 * Change password (requires current password + revokes all sessions).
 */
authRouter.post(
  '/change-password',
  authenticate,
  validateChangePassword,
  handleValidationErrors,
  changeUserPassword,
);

/**
 * Initiate 2FA setup – returns QR code data URL + manual entry key.
 */
authRouter.post('/2fa/setup', authenticate, setup2fa);

/**
 * Confirm 2FA setup with a valid OTP – activates 2FA on the account.
 */
authRouter.post(
  '/2fa/confirm',
  validateTotpCode,
  handleValidationErrors,
  authenticate,
  confirm2fa,
);

/**
 * Disable 2FA (requires current OTP for confirmation).
 * Not available to Super-Admins (2FA is mandatory for admins).
 */
authRouter.post(
  '/2fa/disable',
  validateTotpCode,
  handleValidationErrors,
  authenticate,
  disable2faHandler,
);
