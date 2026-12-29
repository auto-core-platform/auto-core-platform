import type { INestApplication } from '@nestjs/common';
import { json, type RequestHandler } from 'express';
import { LOANER_PROTOCOL_BODY_LIMIT } from '../../loaner-vehicles/loaner-damage.rules.js';

const LOANER_PROTOCOL_PATH =
  /^\/api\/workshop\/loaner-bookings\/[^/]+\/(?:hand-over|return|return-correction|charges|signatures)\/?$/;

/**
 * Only authenticated POSTs get the large limit (AUT-2753): everything else keeps Nest's default.
 * Hand-over and return carry camera photos (AUT-2014). Nest registers its default 100 KB JSON parser on `init()`;
 * a body parsed here is skipped there. Call before `init()`.
 */
export function configureLoanerProtocolBodyParser(app: INestApplication): void {
  const parser = json({ limit: LOANER_PROTOCOL_BODY_LIMIT });
  // Nest skips its global parser when a middleware named `jsonParser` exists; this wrapper must not carry that name.
  const loanerProtocolJsonParser: RequestHandler = (req, res, next) => {
    if (
      req.method === 'POST' &&
      typeof req.headers.authorization === 'string' &&
      req.headers.authorization.length > 0 &&
      LOANER_PROTOCOL_PATH.test(req.path)
    ) {
      parser(req, res, next);
      return;
    }
    next();
  };
  app.use(loanerProtocolJsonParser);
}
