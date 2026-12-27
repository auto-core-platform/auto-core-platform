import { format, isValid, parseISO } from "date-fns"

import type { Invoice } from "@/api/types"
import { formatIsoDateTimeInZone } from "@/lib/format"
import { isDateOutOfRange } from "@/lib/invoice-date-plausibility"
import { DEFAULT_TIME_ZONE } from "@/lib/i18n/constants"

/** Calendar day of an API date (`2026-11-30T00:00:00.000Z` or `2026-11-30`) without timezone shifts. */
function calendarDay(value: string | null | undefined): Date | null {
  if (!value) return null
  const parsed = parseISO(value.slice(0, 10))
  return isValid(parsed) ? parsed : null
}

/** Calendar day of an invoice timestamp in the business time zone, as the issued invoice and the detail page use it. */
function invoiceDay(value: string): Date | null {
  return calendarDay(formatIsoDateTimeInZone(value, DEFAULT_TIME_ZONE))
}

/**
 * Supply dates shown in the draft. A draft without stored dates starts on its invoice date,
 * the same default the issued invoice and its PDF use.
 */
export function draftSupplyDates(invoice: Pick<Invoice, "date" | "supply_date_from" | "supply_date_to">) {
  const from = calendarDay(invoice.supply_date_from) ?? invoiceDay(invoice.date)
  const to = calendarDay(invoice.supply_date_to)
  return { supplyDate: from, supplyDateTo: to && from && to.getTime() !== from.getTime() ? to : null }
}

/** Autosave payload part. An end before the start and impossible years are never sent. */
export function supplyDatePayload(supplyDate: Date | null, supplyDateTo: Date | null) {
  if (supplyDateRangeError(supplyDate, supplyDateTo) || isDateOutOfRange(supplyDate) || isDateOutOfRange(supplyDateTo)) return {}
  return {
    supplyDateFrom: supplyDate ? format(supplyDate, "yyyy-MM-dd") : null,
    supplyDateTo: supplyDate && supplyDateTo ? format(supplyDateTo, "yyyy-MM-dd") : null,
  }
}

/** Why the supply period is not saveable, if it is not. */
export function supplyDateRangeError(supplyDate: Date | null, supplyDateTo: Date | null): "range" | null {
  return supplyDate && supplyDateTo && supplyDateTo.getTime() < supplyDate.getTime() ? "range" : null
}
