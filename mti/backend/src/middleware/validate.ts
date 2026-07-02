/**
 * MTI – Input Validation Middleware
 *
 * Uses express-validator to validate and sanitise request bodies.
 * All validation errors are collected and returned as a structured
 * JSON response (never a stack trace).
 *
 * Validation rules for:
 * – Registration
 * – Login
 * – Password reset
 * – 2FA setup/confirmation
 * – Password change
 */

import { body, validationResult, ValidationChain } from 'express-validator';
import { Request, Response, NextFunction } from 'express';
import { KENYA_COUNTIES } from '@mti/shared/types';

// ── Validation Result Handler ─────────────────────────────────

/**
 * Run after validation chains.
 * Collects all errors and returns a structured 400 response.
 */
export const handleValidationErrors = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Invalid input. Please check the fields and try again.',
      details: errors.array().map((err) => ({
        field: err.type === 'field' ? err.path : 'unknown',
        message: err.msg as string,
      })),
    });
    return;
  }

  next();
};

// ── Password Strength Rule ────────────────────────────────────

const PASSWORD_RULES = body('password')
  .isLength({ min: 8, max: 128 })
  .withMessage('Password must be 8–128 characters.')
  .matches(/[A-Z]/)
  .withMessage('Password must contain at least one uppercase letter.')
  .matches(/[a-z]/)
  .withMessage('Password must contain at least one lowercase letter.')
  .matches(/[0-9]/)
  .withMessage('Password must contain at least one number.')
  .matches(/[^A-Za-z0-9]/)
  .withMessage('Password must contain at least one special character.');

// ── Validation Chains ─────────────────────────────────────────

export const validateRegister: ValidationChain[] = [
  body('email')
    .isEmail()
    .withMessage('Please enter a valid email address.')
    .normalizeEmail()
    .isLength({ max: 255 })
    .withMessage('Email must not exceed 255 characters.'),

  PASSWORD_RULES,

  body('phoneNumber')
    .matches(/^\+254[0-9]{9}$/)
    .withMessage('Phone number must be in format +254XXXXXXXXX (Kenyan number).'),

  body('fullName')
    .trim()
    .isLength({ min: 2, max: 255 })
    .withMessage('Full name must be 2–255 characters.')
    .matches(/^[a-zA-Z\s'-]+$/)
    .withMessage('Full name can only contain letters, spaces, hyphens, and apostrophes.'),

  body('businessName')
    .trim()
    .isLength({ min: 2, max: 255 })
    .withMessage('Business name must be 2–255 characters.'),

  body('county')
    .isIn(KENYA_COUNTIES as unknown as string[])
    .withMessage(`County must be one of Kenya's 47 counties.`),

  body('role')
    .isIn(['RETAILER', 'WHOLESALER'])
    .withMessage('Role must be RETAILER or WHOLESALER.'),
];

export const validateLogin: ValidationChain[] = [
  body('email')
    .isEmail()
    .withMessage('Please enter a valid email address.')
    .normalizeEmail(),

  body('password')
    .notEmpty()
    .withMessage('Password is required.'),

  body('totpCode')
    .optional()
    .matches(/^[0-9]{6}$/)
    .withMessage('2FA code must be exactly 6 digits.'),
];

export const validatePasswordResetRequest: ValidationChain[] = [
  body('email')
    .isEmail()
    .withMessage('Please enter a valid email address.')
    .normalizeEmail(),
];

export const validatePasswordReset: ValidationChain[] = [
  body('token')
    .notEmpty()
    .withMessage('Reset token is required.')
    .isHexadecimal()
    .withMessage('Invalid reset token format.')
    .isLength({ min: 64, max: 64 })
    .withMessage('Invalid reset token length.'),

  body('newPassword')
    .isLength({ min: 8, max: 128 })
    .withMessage('Password must be 8–128 characters.')
    .matches(/[A-Z]/).withMessage('Password must contain an uppercase letter.')
    .matches(/[a-z]/).withMessage('Password must contain a lowercase letter.')
    .matches(/[0-9]/).withMessage('Password must contain a number.')
    .matches(/[^A-Za-z0-9]/).withMessage('Password must contain a special character.'),
];

export const validateChangePassword: ValidationChain[] = [
  body('currentPassword')
    .notEmpty()
    .withMessage('Current password is required.'),

  body('newPassword')
    .isLength({ min: 8, max: 128 })
    .withMessage('New password must be 8–128 characters.')
    .matches(/[A-Z]/).withMessage('Password must contain an uppercase letter.')
    .matches(/[a-z]/).withMessage('Password must contain a lowercase letter.')
    .matches(/[0-9]/).withMessage('Password must contain a number.')
    .matches(/[^A-Za-z0-9]/).withMessage('Password must contain a special character.')
    .custom((value, { req }) => {
      if (value === (req.body as { currentPassword: string }).currentPassword) {
        throw new Error('New password must be different from your current password.');
      }
      return true;
    }),
];

export const validateTotpCode: ValidationChain[] = [
  body('totpCode')
    .matches(/^[0-9]{6}$/)
    .withMessage('2FA code must be exactly 6 digits.'),
];

export const validateRefreshToken: ValidationChain[] = [
  // Refresh token comes from HttpOnly cookie – nothing to validate in body
  // This chain exists as a placeholder for future body-based refresh scenarios
];
