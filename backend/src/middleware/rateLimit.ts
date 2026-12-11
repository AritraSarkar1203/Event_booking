import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { TooManyRequestsError } from '../common/errors.js';
import { logger } from '../config/logger.js';
import { getRedisClient } from '../config/redis.js';

export interface RateLimitResult {
  count: number;
  ttlSeconds: number;
}

export interface RateLimitStore {
  increment(key: string, windowSeconds: number): Promise<RateLimitResult>;
}

export interface RateLimiterOptions {
  keyPrefix: string;
  windowSeconds: number;
  maxRequests: number;
  store?: RateLimitStore;
  keyGenerator?: (req: Request) => string;
}

const RATE_LIMIT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call("TTL", KEYS[1])
return { current, ttl }
`;

export function createRedisRateLimitStore(): RateLimitStore {
  return {
    async increment(key: string, windowSeconds: number): Promise<RateLimitResult> {
      const redis = getRedisClient();
      if (redis.status === 'wait') {
        await redis.connect();
      }

      const result = (await redis.eval(
        RATE_LIMIT_LUA,
        1,
        key,
        String(windowSeconds),
      )) as [number, number];

      const count = Number(result[0]);
      const ttlSeconds = Number(result[1]) > 0 ? Number(result[1]) : windowSeconds;
      return { count, ttlSeconds };
    },
  };
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const store = options.store ?? createRedisRateLimitStore();

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const clientKey = options.keyGenerator
      ? options.keyGenerator(req)
      : (req.ip ?? req.socket.remoteAddress ?? 'unknown');
    const redisKey = `${options.keyPrefix}:${clientKey}`;

    try {
      const { count, ttlSeconds } = await store.increment(redisKey, options.windowSeconds);
      const remaining = Math.max(0, options.maxRequests - count);

      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
      res.setHeader('X-RateLimit-Reset', String(ttlSeconds));

      if (count > options.maxRequests) {
        res.setHeader('Retry-After', String(ttlSeconds));
        next(new TooManyRequestsError());
        return;
      }

      next();
    } catch (err) {
      // Fail open on transient Redis issues so availability is preserved
      logger.warn({ err, redisKey }, 'Rate limiter failed open due to Redis error');
      next();
    }
  };
}
