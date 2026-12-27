import { isSameDay } from 'date-fns'
import { normalizeApiError } from '@/api/api-error'
import { formatDateTime, formatTimeInZone } from '@/lib/format/display'
import { i18n } from '@/lib/i18n'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

/** Someone else changed or posted the draft; name and time are empty when the server cannot tell. */
export type BillConflict = { kind: 'stale' | 'posted'; changedBy?: string; changedAt?: string }

const TEXT_KEYS = {
  stale: { named: 'purchaseBills.conflict.staleBy', unnamed: 'purchaseBills.conflict.stale' },
  posted: { named: 'purchaseBills.conflict.postedBy', unnamed: 'purchaseBills.conflict.posted' },
} as const

const KINDS: Record<string, BillConflict['kind']> = {
  PURCHASE_INVOICE_STALE: 'stale',
  PURCHASE_INVOICE_ALREADY_POSTED: 'posted',
}

export function billConflictOf(error: unknown): BillConflict | null {
  const apiError = normalizeApiError(error)
  const kind = apiError?.code ? KINDS[apiError.code] : undefined
  if (!apiError || !kind) return null
  return { kind, changedBy: apiError.params.changedBy, changedAt: apiError.params.changedAt }
}

/** The time of day, with the date when it was not today. */
function changeTime(changedAt: string): string {
  return isSameDay(new Date(changedAt), new Date())
    ? (formatTimeInZone(changedAt, DEFAULT_TIME_ZONE) ?? '')
    : formatDateTime(changedAt)
}

/** "Changed by … at …" / "Posted by … at …", or the short form without a name. */
export function billChangeText({ kind, changedBy, changedAt }: BillConflict): string {
  const { named, unnamed } = TEXT_KEYS[kind]
  if (!changedBy || !changedAt) return i18n.t(unnamed, { ns: 'finance' })
  return i18n.t(named, { ns: 'finance', name: changedBy, time: changeTime(changedAt) })
}
