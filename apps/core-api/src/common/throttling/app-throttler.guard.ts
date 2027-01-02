import {
  HttpException,
  HttpStatus,
  type ExecutionContext,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';

export const RATE_LIMITED_CODE = 'RATE_LIMITED';

/** German fallback text; clients translate by `code`. Never carries the framework class name. */
export const RATE_LIMITED_MESSAGE =
  'Zu viele Anfragen. Bitte versuchen Sie es später erneut.';

type ThrottleDetail = { timeToBlockExpire: number; timeToExpire: number };

/**
 * Global throttler guard. Named throttlers only write `Retry-After-<name>`;
 * this one adds the standard `Retry-After` header and answers 429 with the
 * generic code `RATE_LIMITED` instead of "ThrottlerException" (AUT-2620).
 *
 * A block ends as soon as the oldest call leaves the window (AUT-4943). Without `blockDuration` the package
 * blocks for one more full period after the first refused call. A throttler or route that needs a longer
 * block sets its own `blockDuration`.
 */
export class AppThrottlerGuard extends ThrottlerGuard {
  override async onModuleInit(): Promise<void> {
    await super.onModuleInit();
    this.throttlers = this.throttlers.map((throttler) => ({
      ...throttler,
      blockDuration: throttler.blockDuration ?? 0,
    }));
  }

  protected override throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottleDetail,
  ): Promise<void> {
    const seconds = Math.max(
      1,
      Math.ceil(detail.timeToBlockExpire || detail.timeToExpire || 1),
    );
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(seconds));
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: RATE_LIMITED_CODE,
        message: RATE_LIMITED_MESSAGE,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
