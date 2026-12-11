import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../src/config/env.js';
import { authenticate, authorize } from '../../src/middleware/auth.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';

function createAuthTestApp() {
  const app = express();
  app.use(express.json());

  app.get('/protected', authenticate, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  app.get('/admin-only', authenticate, authorize('ADMIN'), (req, res) => {
    res.status(200).json({ ok: true, role: req.user?.role });
  });

  app.use(errorHandler);
  return app;
}

describe('Auth & RBAC Middleware', () => {
  const app = createAuthTestApp();

  it('rejects requests without Authorization header with 401', async () => {
    const res = await request(app).get('/protected');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects expired JWT access tokens with 401 TOKEN_EXPIRED', async () => {
    const expiredToken = jwt.sign(
      { sub: '11111111-1111-4111-8111-111111111111', email: 'a@test.com', role: 'USER', type: 'access' },
      env.JWT_ACCESS_SECRET,
      { expiresIn: -10 },
    );

    const res = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('rejects tokens signed with wrong secret with 401', async () => {
    const badToken = jwt.sign(
      { sub: '11111111-1111-4111-8111-111111111111', email: 'a@test.com', role: 'USER', type: 'access' },
      'wrong-secret-key-not-valid-1234',
      { expiresIn: '15m' },
    );

    const res = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${badToken}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('attaches req.user for valid access tokens and enforces RBAC roles', async () => {
    const userToken = jwt.sign(
      { sub: '11111111-1111-4111-8111-111111111111', email: 'user@test.com', role: 'USER', type: 'access' },
      env.JWT_ACCESS_SECRET,
      { expiresIn: '15m' },
    );
    const adminToken = jwt.sign(
      { sub: '22222222-2222-4222-8222-222222222222', email: 'admin@test.com', role: 'ADMIN', type: 'access' },
      env.JWT_ACCESS_SECRET,
      { expiresIn: '15m' },
    );

    const protectedRes = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${userToken}`);
    expect(protectedRes.status).toBe(200);
    expect(protectedRes.body.user).toEqual({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'user@test.com',
      role: 'USER',
    });

    const forbiddenRes = await request(app)
      .get('/admin-only')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');

    const adminRes = await request(app)
      .get('/admin-only')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.role).toBe('ADMIN');
  });
});
