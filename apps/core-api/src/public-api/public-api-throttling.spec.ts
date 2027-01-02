import type { ExecutionContext } from '@nestjs/common';
import {
  PUBLIC_API_THROTTLER_OPTIONS,
  shouldThrottlePublicApiRoute,
} from './public-api-throttling.js';

describe('shouldThrottlePublicApiRoute (S26)', () => {
  it.each([
    ['/api/public/v1/customers', {}],
    ['/api/PUBLIC/V1/orders?limit=10', {}],
    ['/public\\v1\\vehicles', {}],
    ['/api/customers', { authorization: 'Bearer acp_live_abc_def' }],
    ['/api/customers', { authorization: 'bearer ACP_LIVE_abc_def' }],
  ])('matches %s', (originalUrl, headers) => {
    expect(
      shouldThrottlePublicApiRoute({
        originalUrl,
        url: originalUrl,
        headers,
      }),
    ).toBe(true);
  });

  it.each([
    ['/api/health', {}],
    ['/api/customers', { authorization: 'Bearer eyJhbGciOiJSUzI1NiJ9.a.b' }],
    ['/api/public/health', {}],
  ])('skips %s', (originalUrl, headers) => {
    expect(
      shouldThrottlePublicApiRoute({
        originalUrl,
        url: originalUrl,
        headers,
      }),
    ).toBe(false);
  });

  it('keeps the IP ceiling above the maximum 6000/min per-key DB budget', () => {
    expect(PUBLIC_API_THROTTLER_OPTIONS.limit).toBeGreaterThan(6_000);
    const skipIf = PUBLIC_API_THROTTLER_OPTIONS.skipIf!;
    const contextFor = (originalUrl: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ originalUrl, url: originalUrl, headers: {} }),
        }),
      }) as unknown as ExecutionContext;
    expect(skipIf(contextFor('/api/public/v1/customers'))).toBe(false);
    expect(skipIf(contextFor('/api/health'))).toBe(true);
  });
});
