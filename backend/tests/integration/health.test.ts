import request from 'supertest';
import { createApp } from '../../src/app.js';
import {
  checkDatabaseHealth,
  disconnectDatabase,
} from '../../src/config/database.js';
import { checkRedisHealth, disconnectRedis } from '../../src/config/redis.js';

describe('Health, Readiness, and Infrastructure Connectivity', () => {
  const app = createApp();

  afterAll(async () => {
    await disconnectRedis();
    await disconnectDatabase();
  });

  it('GET /api/v1/health returns 200 OK with service metadata', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
      },
    });
    expect(typeof res.body.data.uptime).toBe('number');
    expect(typeof res.body.data.timestamp).toBe('string');
  });

  it('connects to PostgreSQL and passes health check', async () => {
    const isHealthy = await checkDatabaseHealth();
    expect(isHealthy).toBe(true);
  });

  it('connects to Redis and passes PING health check', async () => {
    const isHealthy = await checkRedisHealth();
    expect(isHealthy).toBe(true);
  });

  it('GET /api/v1/ready returns 200 OK when PostgreSQL and Redis are healthy', async () => {
    const res = await request(app).get('/api/v1/ready');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      data: {
        status: 'ready',
        checks: {
          database: 'up',
          redis: 'up',
        },
      },
    });
  });

  it('GET /api/v1/ready returns 503 when a dependency is unhealthy', async () => {
    const degradedApp = createApp({
      checkDatabase: async () => false,
      checkRedis: async () => true,
    });

    const res = await request(degradedApp).get('/api/v1/ready');

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      success: false,
      data: {
        status: 'degraded',
        checks: {
          database: 'down',
          redis: 'up',
        },
      },
    });
  });
});
