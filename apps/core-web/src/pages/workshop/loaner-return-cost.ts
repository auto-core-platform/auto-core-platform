import { formatCurrency } from '@/lib/format'
import type { LoanerReturnCostPreview, ReturnLoanerBookingPayload } from '@/api/loaner-vehicles'

export type LoanerCostBearer = 'CUSTOMER' | 'GOODWILL' | 'WARRANTY'

export type LoanerReturnCostForm = {
  bearer: LoanerCostBearer
  /** Amount in EUR as typed (comma or dot). */
  amount: string
  reason: string
}

export function parseEuroToCents(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.')
  if (!normalized) return null
  const value = Number(normalized)
  if (!Number.isFinite(value) || value < 0) return null
  return Math.round(value * 100)
}

export function centsToEuroInput(cents: number): string {
  return (cents / 100).toFixed(2)
}

export function initialReturnCostForm(preview: LoanerReturnCostPreview): LoanerReturnCostForm {
  return { bearer: 'CUSTOMER', amount: centsToEuroInput(preview.suggestedCents), reason: '' }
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
