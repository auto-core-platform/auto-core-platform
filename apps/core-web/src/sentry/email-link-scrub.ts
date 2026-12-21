import { FIREBASE_EMAIL_LINK_QUERY_KEYS } from '@/auth/landing-demo-email-link'

// AUT-2739: the e-mail-link login credentials (oobCode, continueUrl, ...) must not reach Sentry in any string of an
// event: request URL, navigation breadcrumbs (from/to), span name and attributes.
const EMAIL_LINK_PARAM = new RegExp(`(^|[?&#])(${FIREBASE_EMAIL_LINK_QUERY_KEYS.join('|')})=[^&#\\s"]*`, 'gi')
const MAX_DEPTH = 12
const EMAIL_LINK_CREDENTIAL = /[?&#](oobCode|oobLink)=/i

/** Replay records page URLs that no hook can rewrite, so it stays off on a page opened from an e-mail link. */
export function hasEmailLinkCredential(url: string): boolean {
  return EMAIL_LINK_CREDENTIAL.test(url)
}

/** Returns the same reference when nothing needed scrubbing. */
export function scrubEmailLinkParams<T>(value: T, depth = 0): T {
  if (depth > MAX_DEPTH) {
    return value
  }
  if (typeof value === 'string') {
    return value.replace(EMAIL_LINK_PARAM, '$1$2=[Filtered]') as T
  }
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => scrubEmailLinkParams(item, depth + 1))
    return items.some((item, index) => item !== value[index]) ? (items as T) : value
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
    const scrubbed = entries.map(([, item]) => scrubEmailLinkParams(item, depth + 1))
    if (!scrubbed.some((item, index) => item !== entries[index][1])) {
      return value
    }
    return Object.fromEntries(entries.map(([key], index) => [key, scrubbed[index]])) as T
  }
  return value
}
