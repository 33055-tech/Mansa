/**
 * MTI – Daraja (M-PESA) Service
 *
 * Handles all outbound calls to Safaricom's Daraja API:
 *   – OAuth token generation and caching (Redis)
 *   – STK Push "Ping" for Till/Pochi verification (KES 1)
 *   – C2B URL registration
 *   – B2C payments (platform-to-wholesaler payouts)
 *
 * All Daraja credentials come from env – never hardcoded.
 * Tokens are cached in Redis with TTL = expiry - 60 s buffer.
 */

import axios, { AxiosInstance, AxiosError } from 'axios';
import { env } from '../config/env';
import { redisClient } from '../config/redis';
import { logger } from '../config/logger';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { prisma } from '../database/prisma/client';
import { writeAuditLog } from './audit.service';
import { AuditAction } from '@prisma/client';

// ── Constants ─────────────────────────────────────────────────

const DARAJA_TOKEN_CACHE_KEY = 'daraja:oauth_token';
const VERIFICATION_AMOUNT    = 1;   // KES 1 "ping" for Till verification
const DARAJA_TOKEN_BUFFER_S  = 60;  // Refresh token 60 s before expiry

// ── Axios client ──────────────────────────────────────────────

const darajaClient: AxiosInstance = axios.create({
  baseURL:        env.DARAJA_BASE_URL,
  timeout:        30_000,
  headers: { 'Content-Type': 'application/json' },
});

// ── Types ─────────────────────────────────────────────────────

export interface StkPushResult {
  checkoutRequestId:  string;
  merchantRequestId:  string;
  responseCode:       string;
  responseDescription: string;
  customerMessage:    string;
}

export interface DarajaTokenResponse {
  access_token:  string;
  expires_in:    string;
}

export interface StkCallbackResult {
  merchantRequestId:  string;
  checkoutRequestId:  string;
  resultCode:         number;
  resultDesc:         string;
  amount?:            number;
  mpesaReceiptNumber?: string;
  phoneNumber?:       string;
  transactionDate?:   string;
}

export interface C2BPaymentNotification {
  transactionType:    string;
  transId:            string;       // M-PESA receipt number
  transTime:          string;
  transAmount:        string;
  businessShortCode:  string;
  billRefNumber:      string;       // Trade credit UUID passed as account reference
  invoiceNumber:      string;
  orgAccountBalance:  string;
  thirdPartyTransId:  string;
  msisdn:             string;       // Retailer phone number
  firstName:          string;
  middleName:         string;
  lastName:           string;
}

export interface B2CResult {
  resultType:         number;
  resultCode:         number;
  resultDesc:         string;
  originatorConversationId: string;
  conversationId:     string;
  transactionId:      string;
  resultParameters?: {
    resultParameter: Array<{ key: string; value: string | number }>;
  };
}

// ── OAuth Token ───────────────────────────────────────────────

/**
 * Fetch a Daraja OAuth2 token.
 * Caches in Redis – valid for ~1 hour.
 * Returns a fresh token if cached one is close to expiry.
 */
export const getDarajaToken = async (): Promise<string> => {
  // Try Redis cache first
  const cached = await redisClient.get(DARAJA_TOKEN_CACHE_KEY);
  if (cached) return cached;

  // Build Basic auth header from consumer key + secret
  const credentials = Buffer.from(
    `${env.DARAJA_CONSUMER_KEY}:${env.DARAJA_CONSUMER_SECRET}`,
  ).toString('base64');

  try {
    const response = await axios.get<DarajaTokenResponse>(
      `${env.DARAJA_BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
      { headers: { Authorization: `Basic ${credentials}` }, timeout: 15_000 },
    );

    const { access_token, expires_in } = response.data;
    const ttl = parseInt(expires_in, 10) - DARAJA_TOKEN_BUFFER_S;

    await redisClient.setex(DARAJA_TOKEN_CACHE_KEY, ttl, access_token);

    logger.info({ ttl }, 'Daraja OAuth token refreshed');
    return access_token;
  } catch (err) {
    const axErr = err as AxiosError;
    logger.error({ status: axErr.response?.status, data: axErr.response?.data }, 'Daraja token fetch failed');
    throw new AppError(
      'Failed to authenticate with M-PESA gateway. Please try again.',
      502,
      ErrorCodes.SERVICE_UNAVAILABLE,
    );
  }
};

// ── STK Push Password ─────────────────────────────────────────

/**
 * Compute the Daraja STK Push password.
 * Format: Base64(shortcode + passkey + timestamp)
 */
const getStkPassword = (timestamp: string): string => {
  const raw = `${env.DARAJA_SHORTCODE}${env.DARAJA_PASSKEY}${timestamp}`;
  return Buffer.from(raw).toString('base64');
};

const getTimestamp = (): string => {
  const now = new Date();
  return (
    now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0') +
    String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0') +
    String(now.getSeconds()).padStart(2, '0')
  );
};

// ── STK Push (Lipa Na M-PESA) ─────────────────────────────────

/**
 * Initiate an STK Push to a customer's phone.
 *
 * Used for:
 *  1. KES 1 "Ping" to verify a Till/Pochi number
 *  2. Settlement prompts (Retailer paying for stock advance)
 *
 * @param phoneNumber  E.164 format e.g. +254711000001
 * @param amountKes    Amount in KES (integer)
 * @param accountRef   Reference shown on customer's phone (max 12 chars)
 * @param description  Transaction description
 */
export const initiateStkPush = async (
  phoneNumber:  string,
  amountKes:    number,
  accountRef:   string,
  description:  string,
): Promise<StkPushResult> => {
  const token     = await getDarajaToken();
  const timestamp = getTimestamp();
  const password  = getStkPassword(timestamp);

  // Normalise phone: +254711000001 → 254711000001
  const normalised = phoneNumber.replace(/^\+/, '');

  try {
    const response = await darajaClient.post<{
      MerchantRequestID:   string;
      CheckoutRequestID:   string;
      ResponseCode:        string;
      ResponseDescription: string;
      CustomerMessage:     string;
    }>(
      '/mpesa/stkpush/v1/processrequest',
      {
        BusinessShortCode: env.DARAJA_SHORTCODE,
        Password:          password,
        Timestamp:         timestamp,
        TransactionType:   'CustomerPayBillOnline',
        Amount:            amountKes,
        PartyA:            normalised,
        PartyB:            env.DARAJA_SHORTCODE,
        PhoneNumber:       normalised,
        CallBackURL:       env.DARAJA_STK_CALLBACK_URL,
        AccountReference:  accountRef.substring(0, 12),
        TransactionDesc:   description.substring(0, 13),
      },
      { headers: { Authorization: `Bearer ${token}` } },
    );

    logger.info(
      { checkoutRequestId: response.data.CheckoutRequestID, phoneNumber: normalised },
      'STK Push initiated',
    );

    return {
      checkoutRequestId:   response.data.CheckoutRequestID,
      merchantRequestId:   response.data.MerchantRequestID,
      responseCode:        response.data.ResponseCode,
      responseDescription: response.data.ResponseDescription,
      customerMessage:     response.data.CustomerMessage,
    };
  } catch (err) {
    const axErr = err as AxiosError<{ errorMessage?: string }>;
    logger.error(
      { status: axErr.response?.status, data: axErr.response?.data },
      'STK Push failed',
    );
    throw new AppError(
      axErr.response?.data?.errorMessage ?? 'Failed to initiate M-PESA payment. Please try again.',
      502,
      ErrorCodes.PAYMENT_FAILED,
    );
  }
};

// ── Till/Pochi Verification Ping ──────────────────────────────

/**
 * Sends a KES 1 STK Push to verify that a Till or Pochi number
 * is active and belongs to the registered user.
 *
 * On success (Daraja callback), the till is marked verified in
 * till_verifications table via the webhook handler.
 */
export const initiateVerificationPing = async (
  userId:            string,
  phoneNumber:       string,
  verificationType:  'TILL' | 'POCHI',
): Promise<{ checkoutRequestId: string }> => {
  // Record the verification attempt
  const verification = await prisma.tillVerification.create({
    data: {
      userId,
      tillOrPochiNumber: phoneNumber,
      verificationType,
      attempts:          1,
      lastAttemptAt:     new Date(),
    },
  });

  const result = await initiateStkPush(
    phoneNumber,
    VERIFICATION_AMOUNT,
    'MTI-VERIFY',
    `Verify ${verificationType}`,
  );

  // Save the checkoutRequestId so the callback can look up this verification
  await prisma.tillVerification.update({
    where: { id: verification.id },
    data:  { checkoutRequestId: result.checkoutRequestId },
  });

  await writeAuditLog({
    actorId:      userId,
    targetUserId: userId,
    action:       AuditAction.DARAJA_STK_PUSH_INITIATED,
    resourceType: 'TillVerification',
    resourceId:   verification.id,
    metadata: {
      verificationType,
      phoneNumber,
      checkoutRequestId: result.checkoutRequestId,
    },
  });

  logger.info(
    { userId, verificationType, checkoutRequestId: result.checkoutRequestId },
    'Verification ping sent',
  );

  return { checkoutRequestId: result.checkoutRequestId };
};

// ── C2B URL Registration ──────────────────────────────────────

/**
 * Register MTI's validation + confirmation URLs with Safaricom.
 * Must be called once when deploying to production.
 * Safaricom will POST to these URLs when a C2B payment is received.
 */
export const registerC2BUrls = async (): Promise<void> => {
  const token = await getDarajaToken();

  try {
    await darajaClient.post(
      '/mpesa/c2b/v1/registerurl',
      {
        ShortCode:       env.DARAJA_SHORTCODE,
        ResponseType:    'Completed',
        ConfirmationURL: env.DARAJA_C2B_CONFIRMATION_URL,
        ValidationURL:   env.DARAJA_C2B_VALIDATION_URL,
      },
      { headers: { Authorization: `Bearer ${token}` } },
    );

    logger.info('C2B URLs registered with Safaricom');
  } catch (err) {
    logger.error({ err }, 'C2B URL registration failed');
    throw err;
  }
};
