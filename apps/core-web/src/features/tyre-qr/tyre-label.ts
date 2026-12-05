import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const SHORT_CODE = /^[0-9a-f]{8}$/i

/** The 8-character label code: the first 8 hex characters of the set id. */
export function tyreSetLabelCode(id: string): string {
  return id.replace(/-/g, '').slice(0, 8).toUpperCase()
}

/** The URL the QR on the A6 label encodes (own origin; the scanner never opens it). */
export function tyreSetLabelUrl(origin: string, id: string): string {
  return `${origin}${APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', id)}`
}

export type TyreLabelInputKind = 'code' | 'url-or-id'

/** Classifies text typed or pasted into a search field; `null` when it cannot be a label. */
export function classifyTyreLabelInput(raw: string): TyreLabelInputKind | null {
  const text = raw.trim()
  if (!text || text.length > 2048) return null
  if (SHORT_CODE.test(text)) return 'code'
  return UUID_IN_TEXT.test(text) ? 'url-or-id' : null
}
