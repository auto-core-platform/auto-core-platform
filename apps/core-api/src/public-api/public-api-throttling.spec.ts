import { shouldThrottlePublicApiRoute } from './public-api-throttling.js';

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
});
