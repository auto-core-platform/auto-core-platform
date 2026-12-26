import type { PurchaseCostType } from './cost-type'
import { addDays, format } from 'date-fns'
import { parseLocalDate } from '@/lib/date-utils'

/** Net days when the vendor has no payment term (AUT-1537). */
export const DEFAULT_PAYMENT_TERM_DAYS = 30

export type VendorPaymentTerms = {
  payment_term_days?: number | null
  skonto_days?: number | null
  skonto_percent?: string | number | null
  /** AUT-3274: travels with the supplier's terms; a saved line without a choice gets it. */
  default_cost_type?: PurchaseCostType | null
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

/** Skonto stored on a saved bill, with the supplier and invoice date it was saved for. */
export type SavedBillSkonto = {
  vendorId: string
  invoiceDate: string
  deadline: string | null
  percent: string | number | null
}

/**
 * Skonto of the bill form (AUT-3255): a saved bill keeps its stored value, also "none". Only a changed
 * supplier or invoice date, like a new bill, takes it from the vendor terms.
 */
export function billFormSkonto(
  saved: SavedBillSkonto | undefined,
  form: { vendorId: string; invoiceDate: string },
  terms: VendorPaymentTerms | null | undefined,
  grossTotal: number,
): SkontoOffer | null {
  if (!saved || saved.vendorId !== form.vendorId || saved.invoiceDate !== form.invoiceDate) {
    return computeSkonto(form.invoiceDate, terms, grossTotal)
  }
  const percent = Number(saved.percent)
  if (!saved.deadline || !(percent > 0)) return null
  return { deadline: saved.deadline.slice(0, 10), percent, amount: Math.round(grossTotal * percent) / 100 }
}

/**
 * Skonto stored on a bill when it was saved. Only an open (posted) bill whose deadline has not passed offers it;
 * bills saved before AUT-1537 have no snapshot.
 */
export function skontoFromSnapshot(
  bill: { status: string; skonto_deadline?: string | null; skonto_percent?: string | null; total_amount: string },
  today: Date,
): SkontoOffer | null {
  if (bill.status !== 'POSTED' || !bill.skonto_deadline) return null
  const deadline = bill.skonto_deadline.slice(0, 10)
  const percent = Number(bill.skonto_percent)
  if (!Number.isFinite(percent) || percent <= 0 || deadline < format(today, 'yyyy-MM-dd')) return null
  return { deadline, percent, amount: Math.round(Number(bill.total_amount) * percent) / 100 }
}
