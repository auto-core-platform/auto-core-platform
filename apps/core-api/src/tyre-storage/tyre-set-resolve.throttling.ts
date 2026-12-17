import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import { AppThrottlerGuard } from '../common/throttling/app-throttler.guard.js';
import type { Request } from 'express';

export const TYRE_SET_RESOLVE_THROTTLER = 'tyre-set-resolve';

type AuthedRequest = Request & {
  user?: { tenantId?: string; userId?: string };
  tyreSetResolveThrottle?: true;
};

/** Throttle key of the signed-in user: tenant and user id, so one user cannot spend another user's budget. */
export function perUserThrottleKey(req: Record<string, unknown>): string {
  const user = (req as { user?: { tenantId?: string; userId?: string } }).user;
  return `${user?.tenantId ?? ''}:${user?.userId ?? ''}`;
}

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
    return !isResolveRequest(request) || !request.tyreSetResolveThrottle;
  },
};

/** Route-level guard (runs after JwtAuthGuard): counts per tenant and user instead of per IP. */
export class TyreSetResolveThrottlerGuard extends AppThrottlerGuard {
  override canActivate(context: ExecutionContext): Promise<boolean> {
    // Only this guard counts the route: the global throttler would count it per IP as well.
    context
      .switchToHttp()
      .getRequest<AuthedRequest>().tyreSetResolveThrottle = true;
    return super.canActivate(context);
  }

  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    return Promise.resolve(perUserThrottleKey(req));
  }
}
