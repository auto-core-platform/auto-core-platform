import { describe, expect, it, jest } from '@jest/globals';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { ScheduledJobTriggerInterceptor } from './scheduled-job-trigger.interceptor.js';
import type { ScheduledJobTriggerService } from './scheduled-job-trigger.service.js';

describe('ScheduledJobTriggerInterceptor', () => {
  it('calls triggerOpportunisticFromRequest on HTTP requests without awaiting or blocking', async () => {
    const mockTriggerService = {
      triggerOpportunisticFromRequest: jest.fn(),
    };

    const interceptor = new ScheduledJobTriggerInterceptor(
      mockTriggerService as unknown as ScheduledJobTriggerService,
    );

    const mockContext = {
      getType: () => 'http',
    } as unknown as ExecutionContext;

    const mockNext: CallHandler = {
      handle: () => of({ ok: true }),
    };

    const stream$ = interceptor.intercept(mockContext, mockNext);
    expect(mockTriggerService.triggerOpportunisticFromRequest).toHaveBeenCalledTimes(1);

    await expect(firstValueFrom(stream$)).resolves.toEqual({ ok: true });
  });

  it('ignores non-HTTP execution contexts', async () => {
    const mockTriggerService = {
      triggerOpportunisticFromRequest: jest.fn(),
    };

    const interceptor = new ScheduledJobTriggerInterceptor(
      mockTriggerService as unknown as ScheduledJobTriggerService,
    );

    const mockContext = {
      getType: () => 'ws',
    } as unknown as ExecutionContext;

    const mockNext: CallHandler = {
      handle: () => of({ ok: true }),
    };

    const stream$ = interceptor.intercept(mockContext, mockNext);
    expect(mockTriggerService.triggerOpportunisticFromRequest).not.toHaveBeenCalled();

    await firstValueFrom(stream$);
  });
});
