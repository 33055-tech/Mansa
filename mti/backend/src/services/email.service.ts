/**
 * MTI – Email Service (Nodemailer)
 *
 * Sends transactional emails:
 * – Email verification
 * – Password reset (30-min expiry link)
 * – 2FA enabled/disabled alerts
 * – Trade credit status notifications
 */

import nodemailer, { Transporter } from 'nodemailer';
import crypto from 'crypto';
import { env } from '../config/env';
import { logger } from '../config/logger';

// ── Transporter (singleton) ───────────────────────────────────

let transporter: Transporter | null = null;

const getTransporter = (): Transporter => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASSWORD,
      },
      pool: true,
      maxConnections: 5,
    });
  }
  return transporter;
};

// ── Email Templates ───────────────────────────────────────────

const baseLayout = (content: string): string => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { font-family: Arial, sans-serif; background: #f5f5f5; margin: 0; padding: 20px; }
    .container { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 8px; overflow: hidden; }
    .header { background: #1a472a; padding: 24px; text-align: center; }
    .header h1 { color: #ffffff; margin: 0; font-size: 24px; }
    .header span { color: #4ade80; }
    .body { padding: 32px; color: #333333; line-height: 1.6; }
    .button { display: inline-block; background: #1a472a; color: #ffffff; padding: 14px 28px;
              border-radius: 6px; text-decoration: none; font-weight: bold; margin: 16px 0; }
    .footer { background: #f9f9f9; padding: 16px; text-align: center; color: #888; font-size: 12px; }
    .warning { background: #fff3cd; border-left: 4px solid #ffc107; padding: 12px; margin: 16px 0; }
    .code { font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #1a472a;
            text-align: center; padding: 16px; background: #f0fdf4; border-radius: 6px; margin: 16px 0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>MTI – <span>Merchant Trust-Link</span></h1>
    </div>
    <div class="body">${content}</div>
    <div class="footer">
      <p>MTI Platform | Nairobi, Kenya | support@mti.co.ke</p>
      <p>This is an automated message. Please do not reply directly to this email.</p>
    </div>
  </div>
</body>
</html>
`;

// ── Send Helpers ──────────────────────────────────────────────

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
}

const sendEmail = async (options: EmailOptions): Promise<void> => {
  try {
    await getTransporter().sendMail({
      from: env.EMAIL_FROM,
      to: options.to,
      subject: options.subject,
      html: options.html,
    });
    logger.info({ to: options.to, subject: options.subject }, 'Email sent');
  } catch (err) {
    logger.error({ err, to: options.to, subject: options.subject }, 'Failed to send email');
    throw err;
  }
};

// ── Email Functions ───────────────────────────────────────────

/**
 * Send email verification link.
 */
export const sendEmailVerification = async (
  to: string,
  fullName: string,
  verificationToken: string,
): Promise<void> => {
  const verifyUrl = `${env.FRONTEND_URL}/verify-email?token=${verificationToken}`;

  await sendEmail({
    to,
    subject: 'Verify your MTI account',
    html: baseLayout(`
      <h2>Welcome to MTI, ${fullName}!</h2>
      <p>Thank you for registering. Please verify your email address to activate your account.</p>
      <p style="text-align: center;">
        <a href="${verifyUrl}" class="button">Verify Email Address</a>
      </p>
      <div class="warning">
        <strong>This link expires in 24 hours.</strong> If you did not create an MTI account, please ignore this email.
      </div>
    `),
  });
};

/**
 * Send password reset link (expires in exactly 30 minutes).
 */
export const sendPasswordReset = async (
  to: string,
  fullName: string,
  resetToken: string,
): Promise<void> => {
  const resetUrl = `${env.FRONTEND_URL}/reset-password?token=${resetToken}`;

  await sendEmail({
    to,
    subject: 'MTI Password Reset Request',
    html: baseLayout(`
      <h2>Password Reset</h2>
      <p>Hello ${fullName},</p>
      <p>We received a request to reset your MTI account password. Click the button below to set a new password.</p>
      <p style="text-align: center;">
        <a href="${resetUrl}" class="button">Reset Password</a>
      </p>
      <div class="warning">
        <strong>⏱ This link expires in 30 minutes.</strong><br>
        If you did not request a password reset, please contact support immediately at support@mti.co.ke.
      </div>
    `),
  });
};

/**
 * Send 2FA enabled confirmation.
 */
export const sendTwoFaEnabled = async (to: string, fullName: string): Promise<void> => {
  await sendEmail({
    to,
    subject: 'Two-Factor Authentication Enabled – MTI',
    html: baseLayout(`
      <h2>2FA Activated ✅</h2>
      <p>Hello ${fullName},</p>
      <p>Two-factor authentication has been successfully enabled on your MTI account.</p>
      <p>You will now need your authenticator app to log in.</p>
      <div class="warning">
        <strong>Not you?</strong> If you did not enable 2FA, please reset your password immediately and contact support.
      </div>
    `),
  });
};

/**
 * Send trade credit approval notification to retailer.
 */
export const sendTradeCreditApproved = async (
  to: string,
  fullName: string,
  details: {
    wholesalerName: string;
    principalKes: string;
    interestRatePct: number;
    dueDate: string;
  },
): Promise<void> => {
  await sendEmail({
    to,
    subject: 'Your Stock Advance has been approved – MTI',
    html: baseLayout(`
      <h2>Stock Advance Approved! 🎉</h2>
      <p>Hello ${fullName},</p>
      <p>Your request for a stock advance has been approved by <strong>${details.wholesalerName}</strong>.</p>
      <table style="width:100%; border-collapse: collapse; margin: 16px 0;">
        <tr><td style="padding:8px; border-bottom:1px solid #eee;">Amount</td><td style="padding:8px; border-bottom:1px solid #eee;"><strong>${details.principalKes}</strong></td></tr>
        <tr><td style="padding:8px; border-bottom:1px solid #eee;">Interest Rate</td><td style="padding:8px; border-bottom:1px solid #eee;">${details.interestRatePct}%</td></tr>
        <tr><td style="padding:8px;">Settlement Due</td><td style="padding:8px;"><strong>${details.dueDate}</strong></td></tr>
      </table>
      <p>Log in to your MTI dashboard to view full details and initiate settlement via M-PESA when ready.</p>
    `),
  });
};

// ── Password Reset Token Helpers ──────────────────────────────

/**
 * Generate a secure password reset token.
 * Returns: { rawToken (send in email), hashedToken (store in DB) }
 */
export const generatePasswordResetToken = (): {
  rawToken: string;
  hashedToken: string;
  expiresAt: Date;
} => {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + env.PASSWORD_RESET_EXPIRES_MINUTES * 60 * 1000);

  return { rawToken, hashedToken, expiresAt };
};

/**
 * Hash a raw token for DB lookup.
 */
export const hashResetToken = (rawToken: string): string =>
  crypto.createHash('sha256').update(rawToken).digest('hex');
