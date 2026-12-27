import { differenceInCalendarDays, format } from "date-fns"

import { isDateOutOfRange } from "@/lib/invoice-date-plausibility"

/** True when the due day lies before the invoice day; empty dates are reported as missing elsewhere. */
export function dueBeforeInvoiceDate(date: Date | null, dueDate: Date | null): boolean {
  return Boolean(date && dueDate && differenceInCalendarDays(dueDate, date) < 0)
}

/**
 * Autosave payload part: the due date goes out only once set by hand, never before today (the earliest
 * invoice date) and never with an impossible year. A cleared one is sent as null, which returns to the payment-term default.
 */
export function dueDatePayload(manual: boolean, dueDate: Date | null, today = new Date()): { dueDate?: string | null } {
  if (!manual || dueBeforeInvoiceDate(today, dueDate) || isDateOutOfRange(dueDate)) return {}
  return { dueDate: dueDate ? format(dueDate, "yyyy-MM-dd") : null }
}
