import { parseEnv } from '../../src/config/env.js';

describe('Environment Configuration (parseEnv)', () => {
  const validBase = {
    NODE_ENV: 'test',
    PORT: '4000',
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/event_booking',
    REDIS_URL: 'redis://localhost:6379',
    JWT_ACCESS_SECRET: 'super-secret-access-key-1234',
    JWT_REFRESH_SECRET: 'super-secret-refresh-key-1234',
  };

  it('parses valid environment variables and applies defaults', () => {
    const parsed = parseEnv(validBase);

    expect(parsed.NODE_ENV).toBe('test');
    expect(parsed.PORT).toBe(4000);
    expect(parsed.HOLD_DURATION_SECONDS).toBe(600);
    expect(parsed.MAX_TICKETS_PER_HOLD).toBe(10);
    expect(parsed.LOG_LEVEL).toBe('info');
  });

  it('throws when DATABASE_URL is missing or invalid', () => {
    expect(() =>
      parseEnv({
        ...validBase,
        DATABASE_URL: 'mysql://localhost:3306/db',
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('throws when REDIS_URL is invalid', () => {
    expect(() =>
      parseEnv({
        ...validBase,
        REDIS_URL: 'http://localhost:6379',
      }),
    ).toThrow(/REDIS_URL/);
  });

  it('throws when JWT secrets are too short', () => {
    expect(() =>
      parseEnv({
        ...validBase,
        JWT_ACCESS_SECRET: 'short',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
  });
});
