import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/config/database.js';
import { disconnectRedis, getRedisClient } from '../../src/config/redis.js';

describe('Auth, RBAC, Rate Limiting, and Audit Logging (Integration)', () => {
  const app = createApp({
    authRateLimitMax: 100,
  });

  const testEmails: string[] = [];

  function uniqueEmail(prefix: string): string {
    const email = `${prefix}-${crypto.randomUUID()}@example.com`;
    testEmails.push(email);
    return email;
  }

  afterEach(async () => {
    if (testEmails.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          metadata: {
            path: ['email'],
            string_contains: '@example.com',
          },
        },
      });
      await prisma.user.deleteMany({
        where: { email: { in: testEmails } },
      });
      testEmails.length = 0;
    }
  });

  afterAll(async () => {
    const redis = getRedisClient();
    const keys = await redis.keys('rl:test-auth:*');
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    await disconnectRedis();
    await disconnectDatabase();
  });

  it('registers a new user, hashes password, returns tokens, and writes AuditLog', async () => {
    const email = uniqueEmail('reg');
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Alice Tester',
      email,
      password: 'Password123!',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user).toMatchObject({
      name: 'Alice Tester',
      email: email.toLowerCase(),
      role: 'USER',
    });
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(typeof res.body.data.tokens.accessToken).toBe('string');
    expect(typeof res.body.data.tokens.refreshToken).toBe('string');

    const dbUser = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    expect(dbUser).not.toBeNull();
    expect(dbUser?.passwordHash).not.toBe('Password123!');
    expect(await bcrypt.compare('Password123!', dbUser!.passwordHash)).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: { actorId: dbUser!.id, action: 'USER_REGISTERED' },
    });
    expect(audit).not.toBeNull();
  });

  it('rejects duplicate registration with 409 EMAIL_ALREADY_EXISTS', async () => {
    const email = uniqueEmail('dup');
    await request(app).post('/api/v1/auth/register').send({
      name: 'First User',
      email,
      password: 'Password123!',
    });

    const dupRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Second User',
      email: email.toUpperCase(),
      password: 'Password123!',
    });

    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('rejects invalid login credentials with 401 and logs USER_LOGIN_FAILED', async () => {
    const email = uniqueEmail('login-fail');
    const regRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Bob Tester',
      email,
      password: 'Password123!',
    });
    const userId = regRes.body.data.user.id as string;

    const failRes = await request(app).post('/api/v1/auth/login').send({
      email,
      password: 'WrongPassword!',
    });

    expect(failRes.status).toBe(401);
    expect(failRes.body.error.code).toBe('INVALID_CREDENTIALS');

    const audit = await prisma.auditLog.findFirst({
      where: { actorId: userId, action: 'USER_LOGIN_FAILED' },
    });
    expect(audit).not.toBeNull();
  });

  it('rotates refresh tokens and revokes entire family on reuse detection', async () => {
    const email = uniqueEmail('rotate');
    const regRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Charlie Tester',
      email,
      password: 'Password123!',
    });

    const userId = regRes.body.data.user.id as string;
    const token1 = regRes.body.data.tokens.refreshToken as string;

    // 1. Rotate token1 -> token2
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token1 });

    expect(refreshRes.status).toBe(200);
    const token2 = refreshRes.body.data.tokens.refreshToken as string;
    expect(token2).not.toBe(token1);

    // 2. Replay compromised token1 -> reuse detected, entire family revoked
    const reuseRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token1 });

    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    const reuseAudit = await prisma.auditLog.findFirst({
      where: { actorId: userId, action: 'REFRESH_TOKEN_REUSE_DETECTED' },
    });
    expect(reuseAudit).not.toBeNull();

    // 3. Even token2 in the same family must now be rejected
    const token2AfterReuse = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token2 });
    expect(token2AfterReuse.status).toBe(401);
  });

  it('rejects expired refresh tokens with 401 REFRESH_TOKEN_EXPIRED', async () => {
    const email = uniqueEmail('expired-rt');
    const regRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Dana Tester',
      email,
      password: 'Password123!',
    });

    const rawRefresh = regRes.body.data.tokens.refreshToken as string;
    const tokenHash = crypto.createHash('sha256').update(rawRefresh).digest('hex');

    await prisma.refreshToken.update({
      where: { tokenHash },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rawRefresh });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');
  });

  it('logs out user, revokes refresh token family, and secures /auth/me', async () => {
    const email = uniqueEmail('logout');
    const regRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Eve Tester',
      email,
      password: 'Password123!',
    });

    const { accessToken, refreshToken } = regRes.body.data.tokens as {
      accessToken: string;
      refreshToken: string;
    };

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.email).toBe(email.toLowerCase());

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ refreshToken });
    expect(logoutRes.status).toBe(200);

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken });
    expect(refreshAfterLogout.status).toBe(401);

    const unauthMe = await request(app).get('/api/v1/auth/me');
    expect(unauthMe.status).toBe(401);
  });

  it('enforces Redis-backed rate limiting on auth endpoints', async () => {
    const strictApp = createApp({
      authRateLimitMax: 2,
      authRateLimitPrefix: 'rl:test-auth',
    });

    const email = uniqueEmail('rl');
    await request(strictApp).post('/api/v1/auth/login').send({
      email,
      password: 'Password123!',
    });
    await request(strictApp).post('/api/v1/auth/login').send({
      email,
      password: 'Password123!',
    });

    const blocked = await request(strictApp).post('/api/v1/auth/login').send({
      email,
      password: 'Password123!',
    });

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
