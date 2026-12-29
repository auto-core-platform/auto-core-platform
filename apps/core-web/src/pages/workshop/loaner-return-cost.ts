import { formatCurrency, formatNumber } from '@/lib/format'
import { parseEuroToCents } from '@/lib/euro-input'
import type { LoanerReturnCostPreview, ReturnLoanerBookingPayload } from '@/api/loaner-vehicles'

export type LoanerCostBearer = 'CUSTOMER' | 'GOODWILL' | 'WARRANTY'

export type LoanerReturnCostForm = {
  bearer: LoanerCostBearer
  /** Amount in EUR as typed ("1.250,00", "25,5", "1250"). */
  amount: string
  reason: string
}

/** Editable euro value in the UI number format, no grouping: 3900 -> "39,00". */
export function centsToEuroInput(cents: number): string {
  return formatNumber(cents / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })
}

export function initialReturnCostForm(preview: LoanerReturnCostPreview): LoanerReturnCostForm {
  return { bearer: 'CUSTOMER', amount: centsToEuroInput(preview.suggestedCents), reason: '' }
}

/** The user changed something of the proposed cost. */
export function isReturnCostEdited(form: LoanerReturnCostForm | null, preview: LoanerReturnCostPreview | undefined): boolean {
  if (!form || !preview) return false
  const proposal = initialReturnCostForm(preview)
  return form.bearer !== proposal.bearer || form.amount !== proposal.amount || form.reason !== proposal.reason
}

/** A reason is needed when the proposal is changed or the customer does not pay. */
export function loanerCostNeedsReason(form: LoanerReturnCostForm, preview: LoanerReturnCostPreview): boolean {
  return form.bearer !== 'CUSTOMER' || parseEuroToCents(form.amount) !== preview.suggestedCents
}

export type LoanerReturnCostCheck = 'ok' | 'amountInvalid' | 'reasonRequired'

export function checkLoanerReturnCost(
  form: LoanerReturnCostForm,
  preview: LoanerReturnCostPreview,
): LoanerReturnCostCheck {
  if (parseEuroToCents(form.amount) == null) return 'amountInvalid'
  if (loanerCostNeedsReason(form, preview) && !form.reason.trim()) return 'reasonRequired'
  return 'ok'
}

export function buildReturnCostPayload(
  form: LoanerReturnCostForm,
  preview: LoanerReturnCostPreview,
): Pick<ReturnLoanerBookingPayload, 'costBearer' | 'feeCents' | 'feeReason'> {
  const cents = parseEuroToCents(form.amount)
  // The proposal can move between preview and save (day boundary): an untouched proposal is left to the server.
  const keepsProposal = form.bearer === 'CUSTOMER' && cents === preview.suggestedCents
  return {
    costBearer: form.bearer,
    feeCents: keepsProposal || cents == null ? undefined : cents,
    feeReason: form.reason.trim() || undefined,
  }
}

export function formatLoanerDailyRate(cents: number | null | undefined, emptyLabel: string): string {
  return cents == null ? emptyLabel : formatCurrency(cents / 100)
}

/** An own invoice needs a customer-borne amount and no order it goes onto instead. */
export function canInvoiceSeparately(form: LoanerReturnCostForm | null, orderId: string): boolean {
  return !orderId && form?.bearer === 'CUSTOMER' && (parseEuroToCents(form.amount) ?? 0) > 0
}

/** The rate of one loan: an agreed 0 reads as free, not as "€ 0,00". */
export function formatAgreedDailyRate(
  cents: number | null | undefined,
  labels: { none: string; free: string },
): string {
  return cents === 0 ? labels.free : formatLoanerDailyRate(cents, labels.none)
}
