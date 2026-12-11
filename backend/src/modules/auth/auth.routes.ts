import { Router } from 'express';
import { asyncHandler } from '../../common/asyncHandler.js';
import { authenticate } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/rateLimit.js';
import { validateRequest } from '../../middleware/validate.js';
import { AuthController } from './auth.controller.js';
import { loginSchema, logoutSchema, refreshSchema, registerSchema } from './auth.schema.js';

export interface AuthRouterOptions {
  authRateLimitMax?: number;
  authRateLimitWindowSeconds?: number;
  authRateLimitPrefix?: string;
}

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const router = Router();
  const controller = new AuthController();

  const strictAuthLimiter = createRateLimiter({
    keyPrefix: options.authRateLimitPrefix ?? 'rl:auth',
    windowSeconds: options.authRateLimitWindowSeconds ?? 60,
    maxRequests: options.authRateLimitMax ?? 20,
  });

  router.post(
    '/register',
    strictAuthLimiter,
    validateRequest(registerSchema),
    asyncHandler(controller.register),
  );

  router.post(
    '/login',
    strictAuthLimiter,
    validateRequest(loginSchema),
    asyncHandler(controller.login),
  );

  router.post(
    '/refresh',
    validateRequest(refreshSchema),
    asyncHandler(controller.refresh),
  );

  router.post(
    '/logout',
    authenticate,
    validateRequest(logoutSchema),
    asyncHandler(controller.logout),
  );

  router.get('/me', authenticate, asyncHandler(controller.me));

  return router;
}
