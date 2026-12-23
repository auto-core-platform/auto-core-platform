import { normalizeApiError } from '@/api/api-error'

export type OrderLoadFailure =
  | { kind: 'otherSite'; siteId: string; siteName: string }
  | { kind: 'notFound' }
  | { kind: 'loadFailed' }

/** Only a 404 means "not found": server errors, no network and a paused (offline) read can be retried (AUT-4020). */
export function orderLoadFailure(error: unknown): OrderLoadFailure {
  const normalized = normalizeApiError(error)
  if (normalized?.status !== 404) return { kind: 'loadFailed' }
  const { siteId, siteName } = normalized.params
  if (normalized.code === 'WORKSHOP_ORDER_AT_OTHER_SITE' && siteId && siteName) {
    return { kind: 'otherSite', siteId, siteName }
  }
  return { kind: 'notFound' }
}
