import type { Event, NodeOptions } from '@sentry/node';
import { redactEventPaths } from './common/logging/redact-request-path.js';
import { sanitizePrismaErrorMessage } from './common/logging/sanitize-prisma-error.js';

/** AUT-2739: headers that may reach Sentry. Everything else (also x-acp-scope-context) is dropped. */
export const SENTRY_HEADER_ALLOWLIST = [
  'user-agent',
  'content-type',
  'x-request-id',
];

export const SENTRY_DATA_COLLECTION: NonNullable<
  NodeOptions['dataCollection']
> = {
  httpBodies: [],
  userInfo: false,
  cookies: false,
  databaseQueryData: false,
  genAI: { inputs: false, outputs: false },
  httpHeaders: {
    request: { allow: SENTRY_HEADER_ALLOWLIST },
    response: false,
  },
};

/** For beforeSend: redacts paths, drops bodies, cookies, client IP and other headers. */
export function scrubSentryEvent<T extends Event>(event: T): T {
  const scrubbed = redactEventPaths(event);
  if (typeof scrubbed.message === 'string') {
    scrubbed.message = sanitizePrismaErrorMessage(scrubbed.message);
  }
  if (typeof scrubbed.logentry?.message === 'string') {
    scrubbed.logentry.message = sanitizePrismaErrorMessage(
      scrubbed.logentry.message,
    );
  }
  if (scrubbed.exception?.values) {
    for (const value of scrubbed.exception.values) {
      if (typeof value.value === 'string') {
        value.value = sanitizePrismaErrorMessage(value.value);
      }
    }
  }
  const request = scrubbed.request;
  if (request) {
    delete request.data;
    delete request.cookies;
    delete request.env;
    if (request.headers) {
      const kept: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        if (SENTRY_HEADER_ALLOWLIST.includes(name.toLowerCase())) {
          kept[name] = value;
        }
      }
      request.headers = kept;
    }
  }
  if (scrubbed.user) {
    delete scrubbed.user.ip_address;
  }
  return scrubbed;
}

const DENIED_SPAN_ATTRIBUTES = [
  'client.address',
  'network.peer.address',
  'user.ip_address',
  'http.request.body.data',
];

/**
 * For beforeSendSpan: redacts paths in the span name and attributes and drops client IP and body. Headers and cookies
 * are filtered by the SDK itself (`dataCollection`).
 */
export function scrubSentrySpan<
  T extends { attributes?: Record<string, unknown> },
>(span: T): T {
  const scrubbed = redactEventPaths(span);
  for (const name of DENIED_SPAN_ATTRIBUTES) {
    delete scrubbed.attributes?.[name];
  }
  return scrubbed;
}
