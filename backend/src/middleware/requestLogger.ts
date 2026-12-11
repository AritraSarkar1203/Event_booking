import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pinoHttp } from 'pino-http';
import { logger } from '../config/logger.js';

export const requestLogger = pinoHttp({
  logger,
  genReqId(req: IncomingMessage, res: ServerResponse): string {
    const existingId = req.headers['x-request-id'];
    if (typeof existingId === 'string' && existingId.trim().length > 0) {
      res.setHeader('x-request-id', existingId);
      return existingId;
    }
    const id = crypto.randomUUID();
    res.setHeader('x-request-id', id);
    return id;
  },
  customLogLevel(_req, res, err): 'info' | 'warn' | 'error' {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
});
