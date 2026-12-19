import { formatCurrency, formatNumber } from '@/lib/format'
import type { LoanerReturnCostPreview, ReturnLoanerBookingPayload } from '@/api/loaner-vehicles'

export type LoanerCostBearer = 'CUSTOMER' | 'GOODWILL' | 'WARRANTY'

export type LoanerReturnCostForm = {
  bearer: LoanerCostBearer
  /** Amount in EUR as typed ("1.250,00", "25,5", "1250"). */
  amount: string
  reason: string
}

const GROUPED_INT = /^\d{1,3}(\.\d{3})+$/
const PLAIN_INT = /^\d+$/

/** Whole-euro part with optional German thousand dots ("1.250", "1250"), or null when malformed. */
function parseEuroInteger(raw: string): number | null {
  if (!GROUPED_INT.test(raw) && !PLAIN_INT.test(raw)) return null
  return Number(raw.replace(/\./g, ''))
}

/**
 * Parses an euro amount typed in German or English style into cents. "1.250", "1.250,00", "1250" and "25,5"
 * are read correctly; anything ambiguous or malformed is rejected (null), never silently misread.
 */
export function parseEuroToCents(raw: string): number | null {
  const text = raw.trim().replace(/\s/g, '')
  if (!text) return null
  const commaParts = text.split(',')
  if (commaParts.length > 2) return null
  const [intPart = '', comma] = commaParts
  let euros: number | null
  let decimals = ''
  if (comma !== undefined) {
    euros = parseEuroInteger(intPart)
    decimals = comma
  } else if (text.includes('.') && !GROUPED_INT.test(text)) {
    // A single dot with 1-2 digits after it is an English decimal point ("39.5").
    const dotParts = text.split('.')
    if (dotParts.length !== 2) return null
    euros = parseEuroInteger(dotParts[0] ?? '')
    decimals = dotParts[1] ?? ''
  } else {
    euros = parseEuroInteger(text)
  }
  if (euros == null || !/^\d{0,2}$/.test(decimals)) return null
  return euros * 100 + Number(decimals.padEnd(2, '0'))
}

/** Editable euro value in the UI number format, no grouping: 3900 -> "39,00". */
export function centsToEuroInput(cents: number): string {
  return formatNumber(cents / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })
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
