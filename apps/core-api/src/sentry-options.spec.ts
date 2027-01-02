import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ErrorEvent } from '@sentry/node';
import {
  SENTRY_DATA_COLLECTION,
  scrubSentryEvent,
  scrubSentrySpan,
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

  it('redacts paths and drops client IP and body from streamed spans', () => {
    const out = scrubSentrySpan({
      name: 'GET /api/public/estimate-approvals/abc',
      attributes: {
        'url.path': '/api/public/estimate-approvals/abc',
        'url.query': 'q=Mustermann',
        'client.address': '1.2.3.4',
        'network.peer.address': '10.0.0.1',
        'user.ip_address': '1.2.3.4',
        'http.request.body.data': '{"password":"x"}',
        'http.request.method': 'GET',
      },
    });
    expect(out.name).toBe('GET /api/public/estimate-approvals/:token');
    expect(out.attributes).toEqual({
      'url.path': '/api/public/estimate-approvals/:token',
      'url.query': ':redacted',
      'http.request.method': 'GET',
    });
  });

  // beforeSendTransaction is a no-op with streamed spans, the SDK default.
  it('is wired to the hooks that run with streamed spans', () => {
    const source = readFileSync(
      join(import.meta.dirname, 'instrument.ts'),
      'utf8',
    );
    expect(source).toContain('beforeSend: scrubSentryEvent,');
    expect(source).toContain('beforeSendSpan: scrubSentrySpan,');
    expect(source).not.toContain('traceLifecycle');
  });

  it('sanitizes Prisma error text in message, logentry.message, and exception values', () => {
    const raw =
      'Invalid `prisma.customer.create()` invocation: Authorization: Bearer secret-token-value-12345';
    const out = scrubSentryEvent({
      type: undefined,
      message: raw,
      logentry: { message: raw },
      exception: { values: [{ value: raw }] },
    } satisfies ErrorEvent);

    expect(out.message).not.toContain('secret-token-value-12345');
    expect(out.logentry?.message).not.toContain('secret-token-value-12345');
    expect(out.exception?.values?.[0]?.value).not.toContain(
      'secret-token-value-12345',
    );
  });
});
