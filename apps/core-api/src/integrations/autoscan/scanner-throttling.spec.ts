import type { ExecutionContext } from '@nestjs/common';
import {
  AUTOSCAN_SOAP_THROTTLER_OPTIONS,
  shouldThrottleAutoscanSoapRoute,
} from './scanner-throttling.js';

describe('shouldThrottleAutoscanSoapRoute (S26)', () => {
  it.each([
    '/api/integrations/autoscan/soap',
    '/api/integrations/autoscan/soap/',
    '/api/INTEGRATIONS/AUTOSCAN/SOAP?wsdl=1',
    '/integrations\\autoscan\\soap#frag',
  ])('matches %s', (originalUrl) => {
    expect(
      shouldThrottleAutoscanSoapRoute({ originalUrl, url: originalUrl }),
    ).toBe(true);
  });

  it.each([
    '/api/health',
    '/api/integrations/autoscan/status',
    '/api/customers',
  ])('skips %s', (originalUrl) => {
    expect(
      shouldThrottleAutoscanSoapRoute({ originalUrl, url: originalUrl }),
    ).toBe(false);
  });

  it('keeps the IP ceiling above the maximum 6000/min per-integration DB budget', () => {
    expect(AUTOSCAN_SOAP_THROTTLER_OPTIONS.limit).toBeGreaterThan(6_000);
    const skipIf = AUTOSCAN_SOAP_THROTTLER_OPTIONS.skipIf!;
    const contextFor = (originalUrl: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ originalUrl, url: originalUrl }),
        }),
      }) as unknown as ExecutionContext;
    expect(skipIf(contextFor('/api/integrations/autoscan/soap'))).toBe(false);
    expect(skipIf(contextFor('/api/health'))).toBe(true);
  });
});
