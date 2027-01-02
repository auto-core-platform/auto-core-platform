import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';

const AUTOSCAN_SOAP_RATE_LIMIT_TTL_MS = 60_000;
/** Must stay above the 1..6000 per-integration DB budget (request_budget_per_minute). */
const AUTOSCAN_SOAP_RATE_LIMIT_MAX = 12_000;

const AUTOSCAN_SOAP_PATH_PATTERN =
  /[\\/]integrations[\\/]autoscan[\\/]soap(?:[\\/]|$)/i;

export function shouldThrottleAutoscanSoapRoute(
  request: Pick<Request, 'originalUrl' | 'url'>,
): boolean {
  const target = (request.originalUrl ?? request.url ?? '').split(/[?#]/, 1)[0];
  return AUTOSCAN_SOAP_PATH_PATTERN.test(target ?? '');
}

export const AUTOSCAN_SOAP_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: 'autoscan-soap-ip',
  ttl: AUTOSCAN_SOAP_RATE_LIMIT_TTL_MS,
  limit: AUTOSCAN_SOAP_RATE_LIMIT_MAX,
  skipIf: (context: ExecutionContext): boolean => {
    const request = context.switchToHttp().getRequest<Request>();
    return !shouldThrottleAutoscanSoapRoute(request);
  },
};
