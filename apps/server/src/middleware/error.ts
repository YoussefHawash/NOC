import type { NextFunction, Request, Response } from 'express';
import { logger } from '../config/logger.js';
import { isProduction } from '../config/env.js';

export function notFound(_req: Request, res: Response): void {
  res.status(404).json({ error: 'not_found', message: 'No such endpoint' });
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  logger.error({ err }, 'Unhandled error');
  const message = err instanceof Error ? err.message : 'Unexpected error';
  res.status(500).json({
    error: 'internal_error',
    // Don't leak internals to the browser in production.
    message: isProduction ? 'Something went wrong on the server' : message,
  });
}
