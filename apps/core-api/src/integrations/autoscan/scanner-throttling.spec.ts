import { shouldThrottleAutoscanSoapRoute } from './scanner-throttling.js';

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
});
