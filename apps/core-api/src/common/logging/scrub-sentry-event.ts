import type { ErrorEvent } from '@sentry/node';

const AUTOSIGN_ROUTE = /\/settings\/integrations\/autosign(?:[/?#]|$)/i;
const SECRET_FIELD = /^(?:apiKey|api_key)$/i;
const FILTERED = '[Filtered]';
const MAX_DEPTH = 8;

function redactSecretFields(value: unknown, depth = 0): void {
  if (depth > MAX_DEPTH || value === null || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_FIELD.test(key)) {
      (value as Record<string, unknown>)[key] = FILTERED;
    } else {
      redactSecretFields(child, depth + 1);
    }
  }
}

/**
 * Sentry can attach the incoming request body to an error event. The autosign connection routes carry the plaintext
 * API key in that body, so the body is dropped there, and any `apiKey` field is filtered on every other route.
 */
export function scrubRequestBody(event: ErrorEvent): ErrorEvent {
  const request = event.request;
  if (!request || request.data === undefined) {
    return event;
  }
  if (AUTOSIGN_ROUTE.test(request.url ?? '')) {
    delete request.data;
    return event;
  }
  if (typeof request.data === 'string') {
    if (/"?api_?key"?\s*[:=]/i.test(request.data)) {
      request.data = FILTERED;
    }
    return event;
  }
  redactSecretFields(request.data);
  return event;
}
