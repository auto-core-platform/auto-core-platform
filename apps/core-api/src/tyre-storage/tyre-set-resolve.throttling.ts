import type { ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';

export const TYRE_SET_RESOLVE_THROTTLER = 'tyre-set-resolve';

type AuthedRequest = Request & {
  user?: { tenantId?: string; userId?: string };
};

function isResolveRequest(request: Request): boolean {
  const path = (request.originalUrl ?? request.url ?? '').split(/[?#]/, 1)[0];
  return /\/tyre-sets\/resolve\/?$/i.test(path);
}

/**
 * 30 requests per minute and user. The global throttler runs before the JWT
 * guard and has no user yet, so it skips this one; the route guard below runs
 * after authentication and applies it.
 */
export const TYRE_SET_RESOLVE_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: TYRE_SET_RESOLVE_THROTTLER,
  limit: 30,
  ttl: 60_000,
  skipIf: (context: ExecutionContext): boolean => {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    return !isResolveRequest(request) || !request.user?.userId;
  },
};

/** Route-level guard (runs after JwtAuthGuard): counts per tenant and user instead of per IP. */
export class TyreSetResolveThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const user = (req as unknown as AuthedRequest).user;
    return Promise.resolve(`${user?.tenantId ?? ''}:${user?.userId ?? ''}`);
  }
}
