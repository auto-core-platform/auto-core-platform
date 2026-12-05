import { Injectable, NestMiddleware } from '@nestjs/common';
import express from 'express';
import type { NextFunction, Response } from 'express';
import type { ScannerRequest } from '../scanner-auth.guard.js';
import {
  parseSoapCall,
  readString,
  SOAP_BODY_LIMIT_BYTES,
  SoapRequestRejectedError,
  type SoapCall,
} from './soap-xml.js';

export type SoapRequest = ScannerRequest & { soapCall?: SoapCall };

const readRawBody = express.raw({
  type: () => true,
  limit: SOAP_BODY_LIMIT_BYTES,
});

/**
 * Reads and parses the SOAP body before the guard runs, because the guard needs the `AuthenticationToken` from
 * it. The body is capped (413) and parsed with entity expansion and declarations off (400 before any parsing). The
 * body is never logged. `GetHealth` authenticates with the Basic credentials only, so it sets no token.
 */
@Injectable()
export class SoapBodyMiddleware implements NestMiddleware {
  use(req: SoapRequest, res: Response, next: NextFunction): void {
    if (req.method !== 'POST') {
      next();
      return;
    }
    readRawBody(req, res, (error?: unknown) => {
      if (error) {
        const status = errorStatus(error);
        res.status(status).end();
        return;
      }
      try {
        const call = parseSoapCall(rawText(req.body));
        req.soapCall = call;
        if (call.operation === 'GetHealth') {
          req.scannerBasicOnly = true;
        } else {
          req.scannerAuthenticationToken = readString(
            call.request,
            'AuthenticationToken',
          );
        }
        next();
      } catch (parseError) {
        if (parseError instanceof SoapRequestRejectedError) {
          res.status(400).end();
          return;
        }
        next(parseError);
      }
    });
  }
}

function rawText(body: unknown): string {
  return Buffer.isBuffer(body) ? body.toString('utf8') : '';
}

function errorStatus(error: unknown): number {
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' && status >= 400 && status < 500
    ? status
    : 400;
}
