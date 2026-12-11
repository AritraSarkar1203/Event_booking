import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { checkDatabaseHealth } from './config/database.js';
import { env } from './config/env.js';
import { checkRedisHealth } from './config/redis.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import type { ReadinessChecks } from './modules/health/health.service.js';

export interface AppDependencies {
  checkDatabase?: () => Promise<boolean>;
  checkRedis?: () => Promise<boolean>;
  authRateLimitMax?: number;
  authRateLimitPrefix?: string;
}

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();

  const allowedOrigins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim());

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    }),
  );
  app.use(requestLogger);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  const readinessChecks: ReadinessChecks = {
    checkDatabase: deps.checkDatabase ?? checkDatabaseHealth,
    checkRedis: deps.checkRedis ?? checkRedisHealth,
  };

  app.use('/api/v1', createHealthRouter(readinessChecks));
  app.use(
    '/api/v1/auth',
    createAuthRouter({
      authRateLimitMax: deps.authRateLimitMax,
      authRateLimitPrefix: deps.authRateLimitPrefix,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
