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

function sanitizeSentryMessages(event: Event): void {
  if (typeof event.message === 'string') {
    event.message = sanitizePrismaErrorMessage(event.message);
  }
  if (typeof event.logentry?.message === 'string') {
    event.logentry.message = sanitizePrismaErrorMessage(event.logentry.message);
  }
  for (const entry of event.exception?.values ?? []) {
    if (typeof entry.value === 'string') {
      entry.value = sanitizePrismaErrorMessage(entry.value);
    }
  }
}

function scrubSentryRequest(request: NonNullable<Event['request']>): void {
  delete request.data;
  delete request.cookies;
  delete request.env;
  if (!request.headers) {
    return;
  }
  request.headers = Object.fromEntries(
    Object.entries(request.headers).filter(([name]) =>
      SENTRY_HEADER_ALLOWLIST.includes(name.toLowerCase()),
    ),
  );
}

/** For beforeSend: redacts paths, drops bodies, cookies, client IP and other headers. */
export function scrubSentryEvent<T extends Event>(event: T): T {
  const scrubbed = redactEventPaths(event);
  sanitizeSentryMessages(scrubbed);
  if (scrubbed.request) {
    scrubSentryRequest(scrubbed.request);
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
