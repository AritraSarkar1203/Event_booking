import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../src/common/errors.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/errorHandler.js';

function createTestApp() {
  const app = express();
  app.use(express.json());

  app.get('/bad-request', (_req, _res, next) => {
    next(new BadRequestError('Invalid payload'));
  });

  app.get('/conflict', (_req, _res, next) => {
    next(new ConflictError('Insufficient seats', 'INSUFFICIENT_INVENTORY'));
  });

  app.get('/not-found', (_req, _res, next) => {
    next(new NotFoundError('Event not found'));
  });

  app.get('/zod-error', (_req, _res, next) => {
    const schema = z.object({ quantity: z.number().int().positive() });
    const parsed = schema.safeParse({ quantity: -1 });
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
  });

  app.get('/unexpected', (_req, _res, next) => {
    next(new Error('Database connection string leaked'));
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('Centralized Error Handler', () => {
  const app = createTestApp();

  it('formats AppError instances with proper HTTP status and error code', async () => {
    const res = await request(app).get('/conflict');

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      success: false,
      error: {
        code: 'INSUFFICIENT_INVENTORY',
        message: 'Insufficient seats',
      },
    });
  });

  it('formats BadRequestError and NotFoundError consistently', async () => {
    const badRes = await request(app).get('/bad-request');
    expect(badRes.status).toBe(400);
    expect(badRes.body.error.code).toBe('BAD_REQUEST');

    const nfRes = await request(app).get('/not-found');
    expect(nfRes.status).toBe(404);
    expect(nfRes.body.error.code).toBe('NOT_FOUND');
  });

  it('formats ZodError as 422 VALIDATION_ERROR with field details', async () => {
    const res = await request(app).get('/zod-error');

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(res.body.error.details)).toBe(true);
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it('masks internal error details on unexpected 500 errors', async () => {
    const res = await request(app).get('/unexpected');

    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('leaked');
  });

  it('returns 404 ROUTE_NOT_FOUND for unknown endpoints', async () => {
    const res = await request(app).get('/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      success: false,
      error: {
        code: 'ROUTE_NOT_FOUND',
      },
    });
  });
});
