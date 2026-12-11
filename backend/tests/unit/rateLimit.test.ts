import express from 'express';
import request from 'supertest';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { createRateLimiter, type RateLimitStore } from '../../src/middleware/rateLimit.js';

describe('Rate Limit Middleware', () => {
  function createLimitedApp(store: RateLimitStore, maxRequests = 2) {
    const app = express();
    app.use(
      createRateLimiter({
        keyPrefix: 'rl:test',
        windowSeconds: 60,
        maxRequests,
        store,
      }),
    );
    app.get('/ping', (_req, res) => {
      res.status(200).json({ ok: true });
    });
    app.use(errorHandler);
    return app;
  }

  it('allows requests within the limit and blocks excess requests with 429', async () => {
    let count = 0;
    const mockStore: RateLimitStore = {
      increment: async () => {
        count += 1;
        return { count, ttlSeconds: 60 };
      },
    };

    const app = createLimitedApp(mockStore, 2);

    const res1 = await request(app).get('/ping');
    expect(res1.status).toBe(200);
    expect(res1.headers['x-ratelimit-limit']).toBe('2');
    expect(res1.headers['x-ratelimit-remaining']).toBe('1');

    const res2 = await request(app).get('/ping');
    expect(res2.status).toBe(200);
    expect(res2.headers['x-ratelimit-remaining']).toBe('0');

    const res3 = await request(app).get('/ping');
    expect(res3.status).toBe(429);
    expect(res3.headers['retry-after']).toBe('60');
    expect(res3.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('fails open if Redis store throws an unexpected error', async () => {
    const failingStore: RateLimitStore = {
      increment: async () => {
        throw new Error('Redis connection refused');
      },
    };

    const app = createLimitedApp(failingStore, 1);
    const res = await request(app).get('/ping');
    expect(res.status).toBe(200);
  });
});
