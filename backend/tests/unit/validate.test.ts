import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { validateRequest } from '../../src/middleware/validate.js';

describe('Request Validation Middleware (validateRequest)', () => {
  const app = express();
  app.use(express.json());

  const schema = {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      page: z.coerce.number().int().min(1).default(1),
    }),
    body: z.object({
      quantity: z.number().int().min(1).max(10),
    }),
  };

  app.post('/events/:id/hold', validateRequest(schema), (req, res) => {
    res.status(200).json({
      params: req.params,
      query: req.query,
      body: req.body,
    });
  });

  app.use(errorHandler);

  it('passes valid params, coerced query, and body to handler', async () => {
    const validUuid = '11111111-1111-4111-8111-111111111111';
    const res = await request(app)
      .post(`/events/${validUuid}/hold?page=3`)
      .send({ quantity: 2 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      params: { id: validUuid },
      query: { page: 3 },
      body: { quantity: 2 },
    });
  });

  it('returns 422 VALIDATION_ERROR when body or params fail Zod schema', async () => {
    const res = await request(app)
      .post('/events/not-a-uuid/hold')
      .send({ quantity: 25 });

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
