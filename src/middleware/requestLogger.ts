import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Assigns a request id (reusing a well-formed incoming x-request-id) and writes
 * one JSON access-log line per request when the response finishes.
 * Request bodies and headers are never logged, so credentials cannot leak into logs.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const requestId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  res.setHeader('x-request-id', requestId);
  (req as Request & { requestId?: string }).requestId = requestId;

  const started = process.hrtime.bigint();
  res.on('finish', () => {
    if (process.env.NODE_ENV === 'test' && process.env.LOG_REQUESTS !== 'true') return;
    const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
    console.log(
      JSON.stringify({
        level: res.statusCode >= 500 ? 'error' : 'info',
        requestId,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      }),
    );
  });
  next();
}
