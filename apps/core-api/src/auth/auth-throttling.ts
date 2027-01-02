import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';

const AUTH_RATE_LIMIT_TTL = 60_000;

export const AUTH_ME_RATE_LIMIT = {
  limit: 120,
  ttl: AUTH_RATE_LIMIT_TTL,
} as const;

export const AUTH_SWITCH_TENANT_RATE_LIMIT = {
  limit: 10,
  ttl: AUTH_RATE_LIMIT_TTL,
} as const;

export function shouldThrottleAuthRoute(
  request: Pick<Request, 'method' | 'originalUrl' | 'url'>,
): boolean {
  const method = request.method?.toUpperCase();
  const rawPath = (request.originalUrl ?? request.url ?? '').split(
    /[?#]/,
    1,
  )[0];
  const normalizedPath = (rawPath ?? '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
  const pathWithoutApiPrefix = normalizedPath.replace(/^\/api(?=\/|$)/, '');

  return (
    (method === 'GET' && pathWithoutApiPrefix === '/auth/me') ||
    (method === 'POST' &&
      (pathWithoutApiPrefix === '/auth/switch-tenant' ||
        pathWithoutApiPrefix === '/auth/scope-context' ||
        pathWithoutApiPrefix === '/auth/logout'))
  );
}

export const AUTH_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: 'default',
  ...AUTH_ME_RATE_LIMIT,
  skipIf: (context: ExecutionContext): boolean => {
    const request = context.switchToHttp().getRequest<Request>();
    return !shouldThrottleAuthRoute(request);
  },
};
