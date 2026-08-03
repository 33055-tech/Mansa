/**
 * MTI – Environment Configuration
 *
 * Validates all required environment variables at startup.
 * If any required variable is missing, the process exits immediately –
 * no silent failures in production.
 */

import dotenv from 'dotenv';
import path from 'path';

// Load backend-local .env first, then fall back to the monorepo root .env.
for (const envPath of [
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../../../.env'),
  path.resolve(process.cwd(), '.env'),
]) {
  dotenv.config({ path: envPath });
}

interface EnvConfig {
  // Application
  NODE_ENV: 'development' | 'staging' | 'production' | 'test';
  APP_PORT: number;
  APP_BASE_URL: string;
  FRONTEND_URL: string;
  ADMIN_INITIAL_EMAIL: string;
  ADMIN_INITIAL_PASSWORD: string;

  // PostgreSQL
  DATABASE_URL: string;

  // MongoDB
  MONGO_URI: string;

  // Redis
  REDIS_HOST: string;
  REDIS_PORT: number;
  REDIS_PASSWORD: string;
  REDIS_DB_CACHE: number;
  REDIS_DB_SESSIONS: number;

  // Elasticsearch
  ELASTICSEARCH_NODE: string;
  ELASTICSEARCH_USERNAME: string;
  ELASTICSEARCH_PASSWORD: string;

  // JWT & Sessions
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_ACCESS_EXPIRES_IN: string;
  JWT_REFRESH_EXPIRES_IN: string;
  COOKIE_SECRET: string;
  PASSWORD_RESET_EXPIRES_MINUTES: number;

  // 2FA
  TOTP_ISSUER: string;
  TOTP_WINDOW: number;

  // Daraja (M-PESA)
  DARAJA_ENVIRONMENT: 'sandbox' | 'production';
  DARAJA_BASE_URL: string;
  DARAJA_CONSUMER_KEY: string;
  DARAJA_CONSUMER_SECRET: string;
  DARAJA_SHORTCODE: string;
  DARAJA_PASSKEY: string;
  DARAJA_STK_CALLBACK_URL: string;
  DARAJA_C2B_VALIDATION_URL: string;
  DARAJA_C2B_CONFIRMATION_URL: string;

  // Platform Wallet
  PLATFORM_REVENUE_WALLET_UUID: string;

  // Email
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_USER: string;
  SMTP_PASSWORD: string;
  EMAIL_FROM: string;

  // Alerting
  SLACK_WEBHOOK_URL: string;
  ALERT_EMAIL: string;

  // Rate Limiting
  RATE_LIMIT_WINDOW_MS: number;
  RATE_LIMIT_MAX_REQUESTS: number;

  // CORS
  ALLOWED_ORIGINS: string;

  // Encryption
  FIELD_ENCRYPTION_KEY: string;
}

/**
 * Parse and validate all environment variables.
 * Collects all errors before throwing so developers see everything at once.
 */
const parseEnv = (): EnvConfig => {
  const errors: string[] = [];

  const requireString = (key: string): string => {
    const val = process.env[key];
    if (!val) errors.push(`Missing required env var: ${key}`);
    return val ?? '';
  };

  const requireInt = (key: string, defaultVal?: number): number => {
    const val = process.env[key];
    if (!val && defaultVal === undefined) {
      errors.push(`Missing required env var: ${key}`);
      return 0;
    }
    const parsed = parseInt(val ?? String(defaultVal), 10);
    if (isNaN(parsed)) errors.push(`Env var ${key} must be an integer, got: ${val}`);
    return parsed;
  };

  const requireEnum = <T extends string>(key: string, allowed: T[]): T => {
    const val = requireString(key) as T;
    if (val && !allowed.includes(val)) {
      errors.push(`Env var ${key} must be one of [${allowed.join(', ')}], got: ${val}`);
    }
    return val;
  };

  const config: EnvConfig = {
    NODE_ENV: requireEnum('NODE_ENV', ['development', 'staging', 'production', 'test']),
    APP_PORT: requireInt('APP_PORT', Number(process.env.PORT ?? 4000)),
    APP_BASE_URL: requireString('APP_BASE_URL'),
    FRONTEND_URL: requireString('FRONTEND_URL'),
    ADMIN_INITIAL_EMAIL: requireString('ADMIN_INITIAL_EMAIL'),
    ADMIN_INITIAL_PASSWORD: requireString('ADMIN_INITIAL_PASSWORD'),

    DATABASE_URL: requireString('DATABASE_URL'),

    MONGO_URI: requireString('MONGO_URI'),

    REDIS_HOST: requireString('REDIS_HOST'),
    REDIS_PORT: requireInt('REDIS_PORT', 6379),
    REDIS_PASSWORD: requireString('REDIS_PASSWORD'),
    REDIS_DB_CACHE: requireInt('REDIS_DB_CACHE', 0),
    REDIS_DB_SESSIONS: requireInt('REDIS_DB_SESSIONS', 1),

    ELASTICSEARCH_NODE: requireString('ELASTICSEARCH_NODE'),
    ELASTICSEARCH_USERNAME: requireString('ELASTICSEARCH_USERNAME'),
    ELASTICSEARCH_PASSWORD: requireString('ELASTICSEARCH_PASSWORD'),

    JWT_ACCESS_SECRET: requireString('JWT_ACCESS_SECRET'),
    JWT_REFRESH_SECRET: requireString('JWT_REFRESH_SECRET'),
    JWT_ACCESS_EXPIRES_IN: requireString('JWT_ACCESS_EXPIRES_IN'),
    JWT_REFRESH_EXPIRES_IN: requireString('JWT_REFRESH_EXPIRES_IN'),
    COOKIE_SECRET: requireString('COOKIE_SECRET'),
    PASSWORD_RESET_EXPIRES_MINUTES: requireInt('PASSWORD_RESET_EXPIRES_MINUTES', 30),

    TOTP_ISSUER: requireString('TOTP_ISSUER'),
    TOTP_WINDOW: requireInt('TOTP_WINDOW', 1),

    DARAJA_ENVIRONMENT: requireEnum('DARAJA_ENVIRONMENT', ['sandbox', 'production']),
    DARAJA_BASE_URL: requireString('DARAJA_BASE_URL'),
    DARAJA_CONSUMER_KEY: requireString('DARAJA_CONSUMER_KEY'),
    DARAJA_CONSUMER_SECRET: requireString('DARAJA_CONSUMER_SECRET'),
    DARAJA_SHORTCODE: requireString('DARAJA_SHORTCODE'),
    DARAJA_PASSKEY: requireString('DARAJA_PASSKEY'),
    DARAJA_STK_CALLBACK_URL: requireString('DARAJA_STK_CALLBACK_URL'),
    DARAJA_C2B_VALIDATION_URL: requireString('DARAJA_C2B_VALIDATION_URL'),
    DARAJA_C2B_CONFIRMATION_URL: requireString('DARAJA_C2B_CONFIRMATION_URL'),

    PLATFORM_REVENUE_WALLET_UUID: requireString('PLATFORM_REVENUE_WALLET_UUID'),

    SMTP_HOST: requireString('SMTP_HOST'),
    SMTP_PORT: requireInt('SMTP_PORT', 587),
    SMTP_USER: requireString('SMTP_USER'),
    SMTP_PASSWORD: requireString('SMTP_PASSWORD'),
    EMAIL_FROM: requireString('EMAIL_FROM'),

    SLACK_WEBHOOK_URL: requireString('SLACK_WEBHOOK_URL'),
    ALERT_EMAIL: process.env.ALERT_EMAIL ?? '',  // Optional – empty string disables email alerts

    RATE_LIMIT_WINDOW_MS: requireInt('RATE_LIMIT_WINDOW_MS', 60000),
    RATE_LIMIT_MAX_REQUESTS: requireInt('RATE_LIMIT_MAX_REQUESTS', 100),

    ALLOWED_ORIGINS: requireString('ALLOWED_ORIGINS'),

    FIELD_ENCRYPTION_KEY: requireString('FIELD_ENCRYPTION_KEY'),
  };

  if (errors.length > 0) {
    // Print all errors at once so devs can fix everything in one pass
    console.error('\n❌ MTI Backend – Environment validation FAILED:\n');
    errors.forEach((e) => console.error(`  • ${e}`));
    console.error('\nFix the above variables in your .env file and restart.\n');
    process.exit(1);
  }

  return config;
};

export const env = parseEnv();
