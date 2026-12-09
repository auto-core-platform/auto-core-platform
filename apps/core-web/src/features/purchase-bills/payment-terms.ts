import { addDays, format } from 'date-fns'
import { parseLocalDate } from '@/lib/date-utils'

/** Net days when the vendor has no payment term (AUT-1537). */
export const DEFAULT_PAYMENT_TERM_DAYS = 30

export type VendorPaymentTerms = {
  payment_term_days?: number | null
  skonto_days?: number | null
  skonto_percent?: string | number | null
}

export type SkontoOffer = { deadline: string; percent: number; amount: number }

function addDaysIso(isoDate: string, days: number): string | null {
  const date = parseLocalDate(isoDate)
  return date ? format(addDays(date, days), 'yyyy-MM-dd') : null
}

/** Due date = invoice date + the vendor's payment term (30 days without one). */
export function computeDueDate(invoiceDate: string, terms?: VendorPaymentTerms | null): string {
  const days = terms?.payment_term_days ?? DEFAULT_PAYMENT_TERM_DAYS
  return addDaysIso(invoiceDate, days) ?? invoiceDate
}

/** Skonto deadline and amount from the invoice date, or null when the vendor grants none. */
export function computeSkonto(
  invoiceDate: string,
  terms: VendorPaymentTerms | null | undefined,
  grossTotal: number,
): SkontoOffer | null {
  const percent = Number(terms?.skonto_percent)
  const days = terms?.skonto_days
  if (days == null || !Number.isFinite(percent) || percent <= 0) return null
  const deadline = addDaysIso(invoiceDate, days)
  if (!deadline) return null
  return { deadline, percent, amount: Math.round(grossTotal * percent) / 100 }
}
