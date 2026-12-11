import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, type ErrorDetail } from '../common/errors.js';
import { logger } from '../config/logger.js';

interface ErrorResponsePayload {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ErrorDetail[];
    requestId?: string;
  };
}

function getRequestId(req: Request): string | undefined {
  const id = (req as Request & { id?: string | number }).id;
  return id !== undefined ? String(id) : undefined;
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(
    new AppError(
      `Route ${req.method} ${req.originalUrl} not found`,
      404,
      'ROUTE_NOT_FOUND',
    ),
  );
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = getRequestId(req);

  if (err instanceof ZodError) {
    const details: ErrorDetail[] = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));

    const payload: ErrorResponsePayload = {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details,
        ...(requestId ? { requestId } : {}),
      },
    };
    res.status(422).json(payload);
    return;
  }

  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    const payload: ErrorResponsePayload = {
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
        ...(requestId ? { requestId } : {}),
      },
    };
    res.status(400).json(payload);
    return;
  }

  if (err instanceof AppError) {
    if (!err.isOperational || err.statusCode >= 500) {
      logger.error({ err, requestId }, 'Application error');
    }

    const payload: ErrorResponsePayload = {
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        ...(requestId ? { requestId } : {}),
      },
    };
    res.status(err.statusCode).json(payload);
    return;
  }

  logger.error({ err, requestId }, 'Unhandled error');
  const payload: ErrorResponsePayload = {
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
      ...(requestId ? { requestId } : {}),
    },
  };
  res.status(500).json(payload);
}
