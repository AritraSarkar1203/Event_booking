import { Router } from 'express';
import { asyncHandler } from '../../common/asyncHandler.js';
import { HealthController } from './health.controller.js';
import { HealthService, type ReadinessChecks } from './health.service.js';

export function createHealthRouter(checks: ReadinessChecks): Router {
  const router = Router();
  const service = new HealthService(checks);
  const controller = new HealthController(service);

  router.get('/health', controller.liveness);
  router.get('/ready', asyncHandler(controller.readiness));

  return router;
}
