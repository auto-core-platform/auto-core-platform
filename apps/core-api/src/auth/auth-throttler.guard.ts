import { Inject } from '@nestjs/common';
import type { Request } from 'express';
import { AppThrottlerGuard } from '../common/throttling/app-throttler.guard.js';
import { shouldThrottleAuthRoute } from './auth-throttling.js';
import { AuthService } from './auth.service.js';

/**
 * AUT-4434: a whole dealership shares one public address, so the sign-in routes count a caller with a
 * valid token per user. Calls without one, and every other route, keep the per-address count.
 */
export class AuthThrottlerGuard extends AppThrottlerGuard {
  @Inject(AuthService)
  private readonly authService!: AuthService;

  protected override async getTracker(req: Request): Promise<string> {
    if (shouldThrottleAuthRoute(req)) {
      const subject = await this.authService.verifiedTokenSubject(
        req.headers.authorization,
      );
      if (subject) return `user:${subject}`;
    }
    return super.getTracker(req);
  }
}
