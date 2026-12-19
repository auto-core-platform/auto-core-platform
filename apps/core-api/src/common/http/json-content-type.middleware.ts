import { UnsupportedMediaTypeException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

const UNSUPPORTED_MEDIA_TYPE_CODE = 'UNSUPPORTED_MEDIA_TYPE';

const BODY_METHODS = new Set(['POST', 'PATCH', 'PUT']);

/**
 * Routes that read their own body: the SOAP scanner endpoint, and the MCP transport, which answers non-JSON
 * with its own JSON-RPC error envelope (the SDK codes stay as they are, AUT-2621).
 */
const RAW_BODY_PATH = /^\/api\/(?:integrations\/autoscan\/soap|mcp)(?:\/|$)/;

function hasBody(req: Request): boolean {
  if (req.headers['transfer-encoding'] !== undefined) {
    return true;
  }
  const length = Number(req.headers['content-length']);
  return Number.isFinite(length) && length > 0;
}

/**
 * AUT-2621: write requests carry JSON only (or multipart for uploads). `text/plain` and
 * `application/x-www-form-urlencoded` used to be parsed or silently dropped; they now answer 415.
 * Requests without a body keep working. Call before `init()`.
 */
const jsonContentTypeGuard: RequestHandler = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (
    !BODY_METHODS.has(req.method) ||
    !hasBody(req) ||
    RAW_BODY_PATH.test(req.path) ||
    req.is(['application/json', 'multipart/form-data'])
  ) {
    next();
    return;
  }
  next(
    new UnsupportedMediaTypeException({
      statusCode: 415,
      message: 'Only application/json request bodies are supported.',
      error: 'Unsupported Media Type',
      code: UNSUPPORTED_MEDIA_TYPE_CODE,
    }),
  );
};

export function configureJsonContentTypeGuard(app: INestApplication): void {
  app.use(jsonContentTypeGuard);
}
