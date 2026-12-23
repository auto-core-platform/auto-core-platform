import type { CanActivate, ExecutionContext, Type } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';
import { perUserThrottleKey } from '../../tyre-storage/tyre-set-resolve.throttling.js';
import { AppThrottlerGuard } from './app-throttler.guard.js';

type MarkedRequest = Request & { previewThrottles?: Set<string> };

/**
 * 20 PDF previews per minute and user, because every request starts a compiler. The global throttler runs
 * before the JWT guard and has no user yet, so it skips this one; the route guard runs after authentication.
 */
export function createPreviewThrottle(
  name: string,
  path: RegExp,
): { options: ThrottlerOptions; guard: Type<CanActivate> } {
  const options: ThrottlerOptions = {
    name,
    limit: 20,
    ttl: 60_000,
    skipIf: (context: ExecutionContext): boolean => {
      const request = context.switchToHttp().getRequest<MarkedRequest>();
      const url = request.originalUrl ?? request.url ?? '';
      return (
        !path.test(url.split(/[?#]/, 1)[0] ?? '') ||
        !request.previewThrottles?.has(name)
      );
    },
  };
  /** Route-level guard: counts per tenant and user instead of per IP. */
  class PreviewThrottlerGuard extends AppThrottlerGuard {
    override canActivate(context: ExecutionContext): Promise<boolean> {
      const request = context.switchToHttp().getRequest<MarkedRequest>();
      request.previewThrottles = new Set([name]);
      return super.canActivate(context);
    }

    protected override getTracker(
      req: Record<string, unknown>,
    ): Promise<string> {
      return Promise.resolve(perUserThrottleKey(req));
    }
  }
  return { options, guard: PreviewThrottlerGuard };
}
