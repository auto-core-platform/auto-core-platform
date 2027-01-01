import { getErrorBody, isFiscalPeriodClosed } from '@/lib/error-utils'
import { formatLocalDateInZone } from '@/lib/format/timezone'

/** Site time zone assumed when the invoice view has none (the platform default site). */
export const DEFAULT_SITE_TIMEZONE = 'Europe/Vienna'

/**
 * Pre-filled credit note date (AUT-2944): today in the site time zone, never before the invoice date. A credit
 * note dated like an old invoice would land in a closed month or hit the fiscal lock.
 */
export function defaultCreditNoteDate(invoiceDate: string, siteTimezone: string, now: Date = new Date()): string {
  const today = formatLocalDateInZone(now, siteTimezone)
  return invoiceDate > today ? invoiceDate : today
}

/** Lock day (`YYYY-MM-DD`, last locked day) of the error of a closed booking day, or null for any other error. */
export function readFiscalLockDay(error: unknown): string | null {
  const body = getErrorBody(error)
  if (!body || !isFiscalPeriodClosed(error)) return null
  const day = body.lockDay ?? body.params?.lockDay
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null
}

/** True when a `YYYY-MM-DD` credit date lies on or before the known lock day. */
export function isCreditDateLocked(date: string, lockDay: string | null): boolean {
  return lockDay !== null && date !== '' && date <= lockDay
}
