import type { ErrorEvent } from '@sentry/node';
import { scrubRequestBody } from './scrub-sentry-event.js';

const KEY = 'sk-live-very-secret-key-123';

const eventFor = (url: string, data: unknown): ErrorEvent =>
  ({ type: undefined, request: { url, method: 'POST', data } });

describe('scrubRequestBody (autosign API key never reaches Sentry)', () => {
  it.each([
    'https://app.example.com/api/settings/integrations/autosign/connections',
    'https://app.example.com/api/settings/integrations/autosign/connections/abc?x=1',
  ])('drops the whole request body of %s', (url) => {
    const event = scrubRequestBody(eventFor(url, { apiKey: KEY, baseUrl: 'x' }));
    expect(event.request?.data).toBeUndefined();
    expect(JSON.stringify(event)).not.toContain(KEY);
  });

  it('filters apiKey fields, also nested, on other routes', () => {
    const event = scrubRequestBody(
      eventFor('https://app.example.com/api/other', {
        name: 'a',
        nested: { apiKey: KEY },
      }),
    );
    expect(JSON.stringify(event)).not.toContain(KEY);
    expect(event.request?.data).toEqual({
      name: 'a',
      nested: { apiKey: '[Filtered]' },
    });
  });

  it('filters a raw JSON string body that carries an apiKey', () => {
    const event = scrubRequestBody(
      eventFor('https://app.example.com/api/other', JSON.stringify({ apiKey: KEY })),
    );
    expect(event.request?.data).toBe('[Filtered]');
  });

  it('leaves events without a body untouched', () => {
    const event = eventFor('https://app.example.com/api/x', undefined);
    expect(scrubRequestBody(event)).toBe(event);
  });
});
