/**
 * MTI – Two-Factor Authentication Service (TOTP)
 *
 * Uses speakeasy for RFC 6238 TOTP (Time-based One-Time Passwords).
 * Compatible with Google Authenticator, Authy, and all standard apps.
 *
 * Flow:
 *   1. generateTotpSecret() → returns secret + QR code data URL
 *   2. User scans QR code in their authenticator app
 *   3. User submits 6-digit OTP to verifyTotpSetup()
 *   4. On confirm, secret is encrypted and stored in DB
 *   5. On each login, verifyTotpCode() is called
 */

import speakeasy from 'speakeasy';
import QRCode from 'qrcode';
import crypto from 'crypto';
import { env } from '../config/env';
import { logger } from '../config/logger';

// ── Types ─────────────────────────────────────────────────────

export interface TotpSetupResult {
  secret: string;           // Raw secret (show to user ONCE, then encrypt)
  otpauthUrl: string;       // otpauth:// URI for QR code
  qrCodeDataUrl: string;    // Base64 PNG for displaying QR code in UI
  manualEntryKey: string;   // Formatted for manual entry (XXXX XXXX XXXX ...)
}

// ── Secret Encryption ─────────────────────────────────────────
// TOTP secrets are encrypted at rest using AES-256-GCM.

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;

const getEncryptionKey = (): Buffer => {
  const hexKey = env.FIELD_ENCRYPTION_KEY;
  if (hexKey.length !== 64) {
    throw new Error('FIELD_ENCRYPTION_KEY must be 64 hex characters (32 bytes)');
  }
  return Buffer.from(hexKey, 'hex');
};

/**
 * Encrypt a TOTP secret for storage in the database.
 * Returns: iv:authTag:ciphertext (all hex-encoded, colon-separated)
 */
export const encryptTotpSecret = (plaintext: string): string => {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12); // 96-bit IV for GCM

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    iv.toString('hex'),
    authTag.toString('hex'),
    encrypted.toString('hex'),
  ].join(':');
};

/**
 * Decrypt a stored TOTP secret.
 */
export const decryptTotpSecret = (stored: string): string => {
  const key = getEncryptionKey();
  const [ivHex, authTagHex, encryptedHex] = stored.split(':');

  if (!ivHex || !authTagHex || !encryptedHex) {
    throw new Error('Invalid encrypted secret format');
  }

  const iv        = Buffer.from(ivHex, 'hex');
  const authTag   = Buffer.from(authTagHex, 'hex');
  const encrypted = Buffer.from(encryptedHex, 'hex');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  return decipher.update(encrypted).toString('utf8') + decipher.final('utf8');
};

// ── TOTP Operations ───────────────────────────────────────────

/**
 * Generate a new TOTP secret for a user.
 * Returns everything needed to display the setup QR code.
 */
export const generateTotpSecret = async (
  userEmail: string,
): Promise<TotpSetupResult> => {
  const generated = speakeasy.generateSecret({
    name: `${env.TOTP_ISSUER}:${userEmail}`,
    issuer: env.TOTP_ISSUER,
    length: 20,
  });

  if (!generated.otpauth_url || !generated.base32) {
    throw new Error('Failed to generate TOTP secret');
  }

  // Generate QR code as base64 PNG data URL
  const qrCodeDataUrl = await QRCode.toDataURL(generated.otpauth_url, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 256,
  });

  // Format secret for manual entry (groups of 4)
  const manualEntryKey = (generated.base32 as string)
    .replace(/(.{4})/g, '$1 ')
    .trim()
    .toUpperCase();

  logger.info({ email: userEmail }, '2FA TOTP secret generated');

  return {
    secret: generated.base32 as string,
    otpauthUrl: generated.otpauth_url,
    qrCodeDataUrl,
    manualEntryKey,
  };
};

/**
 * Verify a TOTP code during 2FA setup (before saving secret to DB).
 * Must be correct before we persist the secret.
 */
export const verifyTotpSetup = (secret: string, code: string): boolean => {
  return speakeasy.totp.verify({
    secret,
    encoding: 'base32',
    token: code.replace(/\s/g, ''),  // Strip spaces if user typed manually
    window: env.TOTP_WINDOW,
  });
};

/**
 * Verify a TOTP code during login.
 * Uses the encrypted secret stored in the database.
 */
export const verifyTotpCode = (encryptedSecret: string, code: string): boolean => {
  try {
    const secret = decryptTotpSecret(encryptedSecret);
    return speakeasy.totp.verify({
      secret,
      encoding: 'base32',
      token: code.replace(/\s/g, ''),
      window: env.TOTP_WINDOW,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to verify TOTP code – decryption error');
    return false;
  }
};
