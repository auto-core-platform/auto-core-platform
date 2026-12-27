import { addDays, format, parseISO } from 'date-fns'

import { isDayOutOfRange, shiftYears, siteToday } from '@/lib/date-plausibility'

/** Refused (`outOfRange`) or possible but to be confirmed on issue; the API applies the same rules. */
export type InvoiceDateNote = 'outOfRange' | 'dueFar' | 'supplyFuture' | 'supplyOld'

export type InvoiceDateField = 'dueDate' | 'supplyDate' | 'supplyDateTo'

type DraftDates = Record<InvoiceDateField, Date | null>

const DUE_CONFIRM_AFTER_DAYS = 180

const isoDay = (date: Date) => format(date, 'yyyy-MM-dd')

export function isDateOutOfRange(date: Date | null, today: string = siteToday()): boolean {
  return Boolean(date) && isDayOutOfRange(isoDay(date!), today)
}

function dueNote(day: string, today: string): InvoiceDateNote | null {
  return day > isoDay(addDays(parseISO(today), DUE_CONFIRM_AFTER_DAYS)) ? 'dueFar' : null
}

function supplyNote(day: string, today: string): InvoiceDateNote | null {
  if (day > today) return 'supplyFuture'
  return day < shiftYears(today, -1) ? 'supplyOld' : null
}

export function invoiceDateNote(field: InvoiceDateField, date: Date | null, today: string = siteToday()): InvoiceDateNote | null {
  if (!date) return null
  const day = isoDay(date)
  if (isDayOutOfRange(day, today)) return 'outOfRange'
  return field === 'dueDate' ? dueNote(day, today) : supplyNote(day, today)
}

const FIELDS: readonly InvoiceDateField[] = ['dueDate', 'supplyDate', 'supplyDateTo']

export function hasDateOutOfRange(draft: DraftDates): boolean {
  return FIELDS.some((field) => isDateOutOfRange(draft[field]))
}

/** The unusual dates of a draft, which the issue dialog names and the user confirms. */
export function unusualInvoiceDates(draft: DraftDates, today: string = siteToday()) {
  return FIELDS.flatMap((field) => {
    const date = draft[field]
    const note = invoiceDateNote(field, date, today)
    return date && note && note !== 'outOfRange' ? [{ field, date, note }] : []
  })
}
