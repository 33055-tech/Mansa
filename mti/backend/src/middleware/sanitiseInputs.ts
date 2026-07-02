/**
 * MTI – Input Sanitisation Middleware
 *
 * Strips HTML tags and null bytes from all string fields
 * in req.body, req.query, and req.params.
 *
 * This is a defence-in-depth measure alongside Prisma's prepared statements.
 * Prevents XSS by ensuring user input never contains executable HTML/JS.
 */

import { Request, Response, NextFunction } from 'express';

/**
 * Recursively sanitise all string values in an object.
 * – Removes HTML tags
 * – Removes null bytes
 * – Trims leading/trailing whitespace
 */
const sanitiseValue = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return value
      .replace(/[<>]/g, '')           // Strip < and > (XSS vectors)
      .replace(/\0/g, '')              // Strip null bytes
      .replace(/javascript:/gi, '')    // Strip JS protocol
      .replace(/on\w+\s*=/gi, '')      // Strip event handlers (onclick=, onerror=, etc.)
      .trim();
  }

  if (Array.isArray(value)) {
    return value.map(sanitiseValue);
  }

  if (value !== null && typeof value === 'object') {
    const sanitised: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      sanitised[key] = sanitiseValue(val);
    }
    return sanitised;
  }

  return value;
};

export const sanitiseInputs = (req: Request, _res: Response, next: NextFunction): void => {
  if (req.body) {
    req.body = sanitiseValue(req.body) as typeof req.body;
  }

  if (req.query) {
    req.query = sanitiseValue(req.query) as typeof req.query;
  }

  if (req.params) {
    req.params = sanitiseValue(req.params) as typeof req.params;
  }

  next();
};
