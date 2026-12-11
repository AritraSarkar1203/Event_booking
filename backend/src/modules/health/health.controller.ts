import type { Request, Response } from 'express';
import type { HealthService } from './health.service.js';

export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  liveness = (_req: Request, res: Response): void => {
    const data = this.healthService.getLiveness();
    res.status(200).json({
      success: true,
      data,
    });
  };

  readiness = async (_req: Request, res: Response): Promise<void> => {
    const data = await this.healthService.getReadiness();
    const isReady = data.status === 'ready';
    res.status(isReady ? 200 : 503).json({
      success: isReady,
      data,
    });
  };
}
