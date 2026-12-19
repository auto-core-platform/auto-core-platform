import type { ErrorEvent, Event } from '@sentry/node';
import {
  SENTRY_DATA_COLLECTION,
  scrubSentryEvent,
} from './sentry-options.js';

describe('Sentry options (AUT-2739)', () => {
  it('turns off bodies, user info, cookies and query data', () => {
    expect(SENTRY_DATA_COLLECTION).toMatchObject({
      httpBodies: [],
      userInfo: false,
      cookies: false,
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      httpHeaders: {
        request: { allow: ['user-agent', 'content-type', 'x-request-id'] },
      },
    });
  });

  it('drops request.data and client IP from a 5xx event with a JSON body', () => {
    const event: ErrorEvent = {
      type: undefined,
      request: {
        url: 'http://x/api/voice-translation/settings',
        data: '{"serviceAccountKey":"secret"}',
        cookies: { a: 'b' },
        headers: {
          'content-type': 'application/json',
          'x-acp-scope-context': 'signed',
          'user-agent': 'jest',
        },
      },
      user: { ip_address: '1.2.3.4', id: 'u1' },
    };
    const out = scrubSentryEvent(event);
    expect(out.request?.data).toBeUndefined();
    expect(out.request?.cookies).toBeUndefined();
    expect(out.user?.ip_address).toBeUndefined();
    expect(out.request?.headers).toEqual({
      'content-type': 'application/json',
      'user-agent': 'jest',
    });
  });

  it('scrubs transactions and approval paths too', () => {
    const event: Event = {
      type: 'transaction',
      transaction: 'GET /api/public/estimate-approvals/abc',
      request: { data: 'x', headers: { 'x-acp-scope-context': 't' } },
    };
    const out = scrubSentryEvent(event);
    expect(out.transaction).toBe('GET /api/public/estimate-approvals/:token');
    expect(out.request?.data).toBeUndefined();
    expect(out.request?.headers).toEqual({});
  });
});
