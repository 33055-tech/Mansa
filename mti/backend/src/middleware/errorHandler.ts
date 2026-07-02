/**
 * MTI – Global Error Handler
 *
 * Intercepts all errors thrown in route handlers.
 * Rules:
 *  – NEVER expose stack traces in production.
 *  – ALWAYS return a structured JSON error envelope.
 *  – Log the full error internally for observability.
 */

import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode: number, code: string, isOperational = true) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, new.target.prototype);
    Error.captureStackTrace(this, this.constructor);
  }
}

/** Standard error codes used across the MTI API. */
export const ErrorCodes = {
  // Auth
  UNAUTHORISED: 'UNAUTHORISED',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_TOKEN: 'INVALID_TOKEN',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TWO_FA_REQUIRED: 'TWO_FA_REQUIRED',
  TWO_FA_INVALID: 'TWO_FA_INVALID',

  // Validation
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  MISSING_REQUIRED_FIELD: 'MISSING_REQUIRED_FIELD',

  // Resources
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',

  // Trade Credit Engine
  SOFT_LOCK_ACTIVE: 'SOFT_LOCK_ACTIVE',
  CAPACITY_EXCEEDED: 'CAPACITY_EXCEEDED',
  INSUFFICIENT_MTI_SCORE: 'INSUFFICIENT_MTI_SCORE',

  // Payments
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  WALLET_INSUFFICIENT_FUNDS: 'WALLET_INSUFFICIENT_FUNDS',

  // System
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

interface ErrorResponse {
  success: false;
  code: string;
  message: string;
  details?: unknown;
}

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  // Operational errors – expected, safe to surface message to client
  if (err instanceof AppError && err.isOperational) {
    logger.warn(
      { code: err.code, statusCode: err.statusCode, path: req.path },
      err.message,
    );

    const response: ErrorResponse = {
      success: false,
      code: err.code,
      message: err.message,
    };

    res.status(err.statusCode).json(response);
    return;
  }

  // Unexpected / programming errors – log full details, hide from client
  logger.error(
    { err, path: req.path, method: req.method },
    'Unexpected internal error',
  );

  const response: ErrorResponse = {
    success: false,
    code: ErrorCodes.INTERNAL_ERROR,
    message:
      process.env.NODE_ENV === 'development'
        ? err.message // Helpful during development
        : 'An unexpected error occurred. Our team has been notified.', // Safe in production
  };

  res.status(500).json(response);
};
