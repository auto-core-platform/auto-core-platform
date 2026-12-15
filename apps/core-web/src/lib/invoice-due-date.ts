import { differenceInCalendarDays, format } from "date-fns"

/** True when the due day lies before the invoice day; empty dates are reported as missing elsewhere. */
export function dueBeforeInvoiceDate(date: Date | null, dueDate: Date | null): boolean {
  return Boolean(date && dueDate && differenceInCalendarDays(dueDate, date) < 0)
}

/** Autosave payload part: the due date goes out only once set by hand and never before the invoice date. */
export function dueDatePayload(manual: boolean, date: Date | null, dueDate: Date | null): { dueDate?: string } {
  if (!manual || !dueDate || dueBeforeInvoiceDate(date, dueDate)) return {}
  return { dueDate: format(dueDate, "yyyy-MM-dd") }
}
