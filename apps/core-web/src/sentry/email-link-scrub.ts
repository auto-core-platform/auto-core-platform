import { FIREBASE_EMAIL_LINK_QUERY_KEYS } from '@/auth/firebase-email-link-query-keys'

// AUT-2739: the e-mail-link login credentials (oobCode, continueUrl, ...) must not reach Sentry in any string of an
// event: request URL, navigation breadcrumbs (from/to), span name and attributes.
const EMAIL_LINK_PARAM = new RegExp(`(^|[?&#])(${FIREBASE_EMAIL_LINK_QUERY_KEYS.join('|')})=[^&#\\s"]*`, 'gi')
const MAX_DEPTH = 12
const EMAIL_LINK_CREDENTIAL = /[?&#](oobCode|oobLink)=/i

/** Replay records page URLs that no hook can rewrite, so it stays off on a page opened from an e-mail link. */
export function hasEmailLinkCredential(url: string): boolean {
  return EMAIL_LINK_CREDENTIAL.test(url)
}

/**
 * Returns the same reference when nothing needed scrubbing. Console breadcrumbs pass raw arguments, so each object is
 * visited once: a back-reference becomes "[Circular]" (never the unscrubbed original).
 */
export function scrubEmailLinkParams<T>(value: T, depth = 0, seen = new WeakMap<object, unknown>()): T {
  if (typeof value === 'string') {
    return value.replace(EMAIL_LINK_PARAM, '$1$2=[Filtered]') as T
  }
  if (depth > MAX_DEPTH || value === null || typeof value !== 'object') {
    return value
  }
  if (seen.has(value)) {
    return seen.get(value) as T
  }
  seen.set(value, '[Circular]')
  const entries = Object.entries(value)
  const scrubbed = entries.map(([, item]) => scrubEmailLinkParams(item as unknown, depth + 1, seen))
  let result: unknown = value
  if (scrubbed.some((item, index) => item !== entries[index][1])) {
    result = Array.isArray(value)
      ? scrubbed
      : Object.fromEntries(entries.map(([key], index) => [key, scrubbed[index]]))
  }
  seen.set(value, result)
  return result as T
}
