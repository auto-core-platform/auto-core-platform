import { describe, expect, it } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { TYRE_SET_RESOLVE_THROTTLER_OPTIONS } from './tyre-set-resolve.throttling.js';

function contextFor(request: object): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('TYRE_SET_RESOLVE_THROTTLER_OPTIONS skipIf', () => {
  const skipIf = TYRE_SET_RESOLVE_THROTTLER_OPTIONS.skipIf as (
    context: ExecutionContext,
  ) => boolean;

  it.each([
    ['/api/tyre-sets/resolve?code=x', undefined, true],
    ['/api/tyre-sets/resolve?code=x', true, false],
    ['/api/tyre-sets/abc', true, true],
  ])('for %s with route guard flag %s skips: %s', (url, flag, expected) => {
    expect(
      skipIf(contextFor({ originalUrl: url, tyreSetResolveThrottle: flag })),
    ).toBe(expected);
  });
});
