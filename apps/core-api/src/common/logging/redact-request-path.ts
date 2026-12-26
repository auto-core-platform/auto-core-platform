import { redactPersonalData } from './redact-personal-data.js';

/**
 * The approval link token is a credential that sits in the URL path (ADR-0025 §7). Anything that logs or reports a
 * request path passes it through here, so the token never reaches application logs or error reports.
 *
 * The token follows `estimate-approvals` or `consent-unsubscribe` (marketing unsubscribe link) and a separator. The router reads a backslash as a separator and routes the
 * segment in any letter case, so either separator and any case count. The token ends at the next separator, a query
 * or a fragment.
 */
const APPROVAL_TOKEN_SEGMENT =
  /((?:estimate-approvals|consent-unsubscribe)[\\/])[^\\/?#\s"]+/gi;

/** The global search text is customer data (names, emails, phones, plates), so nothing of its query string is logged. */
const SEARCH_QUERY = /(\/search\/?)\?[^#\s"]*/gi;
const SEARCH_STREAM_PATH = /\/api\/search\/stream\/?(?:[?#]|$)/i;

/**
 * Query strings carry search terms (names, e-mails, phones), often percent-encoded, so error reports keep
 * none of them. Sentry attaches them under these keys and inside full URLs.
 */
const QUERY_STRING_KEYS = new Set(['query_string', 'url.query', 'http.query']);
const URL_QUERY = /((?:https?:\/\/|\/)[^\s"?#]*)\?[^#\s"]*/g;

const MAX_SCRUB_DEPTH = 12;

export function redactRequestPath(path: string): string {
  return path
    .replace(APPROVAL_TOKEN_SEGMENT, '$1:token')
    .replace(SEARCH_QUERY, '$1?:redacted');
}

/**
 * Redacts every string inside a Sentry event (request URL, transaction name, breadcrumbs, and so on). Bounded
 * depth, so a cyclic object cannot loop.
 */
export function redactEventPaths<T>(value: T): T {
  const scrubbed = scrubValue(value, 0) as T;
  if (
    scrubbed !== null &&
    typeof scrubbed === 'object' &&
    'request' in scrubbed &&
    isSearchStreamRequest(scrubbed.request)
  ) {
    delete scrubbed.request.data;
  }
  return scrubbed;
}

function isSearchStreamRequest(
  request: unknown,
): request is Record<string, unknown> {
  return (
    request !== null &&
    typeof request === 'object' &&
    'url' in request &&
    typeof request.url === 'string' &&
    SEARCH_STREAM_PATH.test(request.url)
  );
}

function scrubValue(value: unknown, depth: number): unknown {
  if (depth > MAX_SCRUB_DEPTH) {
    return value;
  }
  if (typeof value === 'string') {
    return redactPersonalData(
      redactRequestPath(value).replace(URL_QUERY, '$1?:redacted'),
    );
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => scrubValue(item, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    const scrubbed: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      scrubbed[key] =
        QUERY_STRING_KEYS.has(key) && item
          ? ':redacted'
          : scrubValue(item, depth + 1);
    }
    return scrubbed;
  }
  return value;
}
