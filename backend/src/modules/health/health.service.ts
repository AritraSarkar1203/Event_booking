export interface ReadinessChecks {
  checkDatabase: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
}

export interface HealthStatus {
  status: 'ok';
  uptime: number;
  timestamp: string;
}

export interface ReadinessStatus {
  status: 'ready' | 'degraded';
  timestamp: string;
  checks: {
    database: 'up' | 'down';
    redis: 'up' | 'down';
  };
}

export class HealthService {
  constructor(private readonly checks: ReadinessChecks) {}

  getLiveness(): HealthStatus {
    return {
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    };
  }

  async getReadiness(): Promise<ReadinessStatus> {
    const [dbUp, redisUp] = await Promise.all([
      this.checks.checkDatabase(),
      this.checks.checkRedis(),
    ]);

    return {
      status: dbUp && redisUp ? 'ready' : 'degraded',
      timestamp: new Date().toISOString(),
      checks: {
        database: dbUp ? 'up' : 'down',
        redis: redisUp ? 'up' : 'down',
      },
    };
  }
}
