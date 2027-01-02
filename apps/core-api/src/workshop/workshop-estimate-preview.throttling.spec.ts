import { describe, expect, it } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS } from './workshop-estimate-preview.throttling.js';

function contextFor(request: object): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS skipIf', () => {
  const skipIf = WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS.skipIf as (
    context: ExecutionContext,
  ) => boolean;

  it('limits a draft preview to 20 per minute', () => {
    expect(WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS).toMatchObject({
      limit: 20,
      ttl: 60_000,
    });
  });

  it.each([
    ['/api/workshop/estimates/v1/preview', undefined, true],
    ['/api/workshop/estimates/v1/preview?x=1', true, false],
    ['/api/workshop/estimates/v1/pdf', true, true],
    ['/api/workshop/estimates/v1', true, true],
  ])('for %s with route guard flag %s skips: %s', (url, flag, expected) => {
    expect(
      skipIf(
        contextFor({
          originalUrl: url,
          previewThrottles:
            flag && new Set([WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS.name]),
        }),
      ),
    ).toBe(expected);
  });
});
