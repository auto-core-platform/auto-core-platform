import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import { AppThrottlerGuard } from '../common/throttling/app-throttler.guard.js';
import type { Request } from 'express';
import { perUserThrottleKey } from '../tyre-storage/tyre-set-resolve.throttling.js';

export const WORKSHOP_ESTIMATE_PREVIEW_THROTTLER = 'workshop-estimate-preview';

type AuthedRequest = Request & {
  workshopEstimatePreviewThrottle?: true;
};

function isPreviewRequest(request: Request): boolean {
  const path = (request.originalUrl ?? request.url ?? '').split(/[?#]/, 1)[0];
  return /\/workshop\/estimates\/[^/]+\/preview\/?$/i.test(path);
}

/**
 * 20 draft previews per minute and user. The global throttler runs before the JWT guard and has no user yet,
 * so it skips this one; the route guard below runs after authentication and applies it.
 */
export const WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: WORKSHOP_ESTIMATE_PREVIEW_THROTTLER,
  limit: 20,
  ttl: 60_000,
  skipIf: (context: ExecutionContext): boolean => {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    return (
      !isPreviewRequest(request) || !request.workshopEstimatePreviewThrottle
    );
  },
};

/** Route-level guard (runs after JwtAuthGuard): counts per tenant and user instead of per IP. */
export class WorkshopEstimatePreviewThrottlerGuard extends AppThrottlerGuard {
  override canActivate(context: ExecutionContext): Promise<boolean> {
    context
      .switchToHttp()
      .getRequest<AuthedRequest>().workshopEstimatePreviewThrottle = true;
    return super.canActivate(context);
  }

  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    return Promise.resolve(perUserThrottleKey(req));
  }
}
