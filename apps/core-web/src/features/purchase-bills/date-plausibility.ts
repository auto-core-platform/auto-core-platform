import { formatLocalDateInZone } from '@/lib/format/timezone'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

/**
 * AUT-3267: plausibility of the dates of a supplier bill, all as `yyyy-MM-dd`. Out of range is refused (the API
 * applies the same limits), everything else is only a hint. Today is the day of the sites (AT and DE share it).
 */
export type InvoiceDateIssue = 'outOfRange' | 'future' | 'olderThan12Months' | 'previousYear'

export const siteToday = () => formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE)

/** Only for comparing `yyyy-MM-dd` text, so a 29 February needs no special case. */
function shiftYears(day: string, years: number): string {
  return `${Number(day.slice(0, 4)) + years}${day.slice(4)}`
}

export function invoiceDateIssue(invoiceDate: string, today: string = siteToday()): InvoiceDateIssue | null {
  if (!invoiceDate) return null
  if (invoiceDate < shiftYears(today, -5) || invoiceDate > shiftYears(today, 1)) return 'outOfRange'
  if (invoiceDate > today) return 'future'
  if (invoiceDate < shiftYears(today, -1)) return 'olderThan12Months'
  return invoiceDate.slice(0, 4) < today.slice(0, 4) ? 'previousYear' : null
}

/** A due date more than 2 years after the bill date is most likely a typo. */
export function isDueFarAfterInvoiceDate(invoiceDate: string, dueDate: string): boolean {
  return Boolean(invoiceDate && dueDate) && dueDate > shiftYears(invoiceDate, 2)
}
