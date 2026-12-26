import type { INestApplication } from '@nestjs/common';
import { json, type RequestHandler } from 'express';

/** The photos, the signature and the fields of one check (the DTO bounds each of them). */
export const ARRIVAL_CHECK_BODY_LIMIT = '3mb';

const ARRIVAL_CHECK_PATH = /^\/api\/vehicle-arrival-checks\/?$/;

/**
 * The arrival check carries camera photos and a signature (AUT-4603). Only authenticated POSTs of that one route get
 * the larger limit, as for the loaner protocols. Call before `init()`.
 */
export function configureArrivalCheckBodyParser(app: INestApplication): void {
  const parser = json({ limit: ARRIVAL_CHECK_BODY_LIMIT });
  // Nest skips its global parser when a middleware named `jsonParser` exists; this wrapper must not carry that name.
  const arrivalCheckJsonParser: RequestHandler = (req, res, next) => {
    if (
      req.method === 'POST' &&
      typeof req.headers.authorization === 'string' &&
      req.headers.authorization.length > 0 &&
      ARRIVAL_CHECK_PATH.test(req.path)
    ) {
      parser(req, res, next);
      return;
    }
    next();
  };
  app.use(arrivalCheckJsonParser);
}
