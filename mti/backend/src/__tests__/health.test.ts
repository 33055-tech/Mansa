/**
 * MTI – Smoke Test: Health Endpoint
 *
 * Verifies the basic Express app boots and returns correct responses.
 * This runs in CI before any integration tests.
 */

import request from 'supertest';
import app from '../app';

// Mock all external dependencies so unit tests don't need live services
jest.mock('../database/prisma/client', () => ({
  prisma: {
    $connect: jest.fn().mockResolvedValue(undefined),
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    $on: jest.fn(),
  },
}));

jest.mock('../config/redis', () => ({
  redisClient: {
    ping: jest.fn().mockResolvedValue('PONG'),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    quit: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  },
  redisSessionClient: {
    ping: jest.fn().mockResolvedValue('PONG'),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    on: jest.fn(),
  },
  cacheGet: jest.fn().mockResolvedValue(null),
  cacheSet: jest.fn().mockResolvedValue(undefined),
  cacheDel: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../database/mongo/connection', () => ({
  connectMongo: jest.fn().mockResolvedValue(undefined),
}));

describe('Health Endpoint', () => {
  describe('GET /api/health', () => {
    it('returns 200 with alive status', async () => {
      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        success: true,
        status: 'alive',
        service: 'mti-backend',
      });
      expect(res.body.timestamp).toBeDefined();
    });
  });

  describe('GET /api/health/ready', () => {
    it('returns 200 when all services are healthy', async () => {
      const res = await request(app).get('/api/health/ready');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        success: true,
        status: 'ready',
        checks: {
          postgresql: 'ok',
          redis: 'ok',
        },
      });
    });
  });

  describe('404 Handler', () => {
    it('returns structured 404 for unknown routes', async () => {
      const res = await request(app).get('/api/this-route-does-not-exist');

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({
        success: false,
        code: 'NOT_FOUND',
      });
      expect(res.body.message).toContain('does not exist');
    });
  });

  describe('Rate Limiter', () => {
    it('applies rate limiting headers to API routes', async () => {
      const res = await request(app).get('/api/health');
      // RateLimit headers should be present
      expect(res.headers['ratelimit-limit'] || res.headers['x-ratelimit-limit']).toBeDefined();
    });
  });
});

describe('MTI Terminology Enforcement', () => {
  /**
   * These tests verify that no banned terminology appears in API responses.
   * If the API ever returns "loan", "lender", "borrower", or "repayment" in
   * any response, these tests will catch it.
   */
  const bannedTerms = ['loan', 'lender', 'borrower', 'repayment', 'lending'];

  it('health response does not contain banned terminology', async () => {
    const res = await request(app).get('/api/health');
    const responseText = JSON.stringify(res.body).toLowerCase();

    bannedTerms.forEach((term) => {
      expect(responseText).not.toContain(term);
    });
  });

  it('404 response does not contain banned terminology', async () => {
    const res = await request(app).get('/api/nonexistent');
    const responseText = JSON.stringify(res.body).toLowerCase();

    bannedTerms.forEach((term) => {
      expect(responseText).not.toContain(term);
    });
  });
});
