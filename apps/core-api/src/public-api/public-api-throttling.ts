import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';

const PUBLIC_API_RATE_LIMIT_TTL_MS = 60_000;
/** Must stay above the 1..6000 per-key DB budget (ADR 2026-10-09-public-api-keys.md §8). */
const PUBLIC_API_RATE_LIMIT_MAX = 12_000;

const PUBLIC_API_V1_PATH_PATTERN = /[\\/]public[\\/]v1(?:[\\/]|$)/i;
const API_KEY_BEARER_PATTERN = /^bearer\s+acp_live_/i;

export function shouldThrottlePublicApiRoute(
  request: Pick<Request, 'originalUrl' | 'url' | 'headers'>,
): boolean {
  const target = (request.originalUrl ?? request.url ?? '').split(/[?#]/, 1)[0];
  if (PUBLIC_API_V1_PATH_PATTERN.test(target ?? '')) {
    return true;
  }
  const authorization = request.headers?.authorization;
  return (
    typeof authorization === 'string' &&
    API_KEY_BEARER_PATTERN.test(authorization.trim())
  );
}

export const PUBLIC_API_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: 'public-api-ip',
  ttl: PUBLIC_API_RATE_LIMIT_TTL_MS,
  limit: PUBLIC_API_RATE_LIMIT_MAX,
  skipIf: (context: ExecutionContext): boolean => {
    const request = context.switchToHttp().getRequest<Request>();
    return !shouldThrottlePublicApiRoute(request);
  },
};
