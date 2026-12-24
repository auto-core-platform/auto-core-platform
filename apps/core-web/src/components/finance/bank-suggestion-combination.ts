import type { BankSuggestion } from '@/api/useBankReconciliation'

export type BankAllocationDraft = {
  invoiceId: string
  invoiceNumber: string
  /** EUR with 2 decimals. */
  amount: string
}

export type BankAllocationPlan = {
  allocations: BankAllocationDraft[]
  /** Cents allocated across the checked invoices. */
  totalCents: number
  /** Cents of the transfer left after the checked invoices. */
  remainingCents: number
  /** More invoices are checked than the transfer can cover. */
  overflow: boolean
}

export function toCents(amount: string | number | null | undefined): number {
  return Math.round(Number(amount ?? 0) * 100)
}

export function centsToAmount(cents: number): string {
  return (cents / 100).toFixed(2)
}

/**
 * Checked invoices are filled in list order, each up to its open amount, until the transfer
 * remainder is used up. An invoice that would get nothing marks the plan as overflowing.
 */
export function planBankAllocations(
  suggestions: readonly BankSuggestion[],
  checkedIds: readonly string[],
  availableAmount: string | number,
): BankAllocationPlan {
  let remainingCents = toCents(availableAmount)
  let overflow = false
  const allocations: BankAllocationDraft[] = []
  for (const suggestion of suggestions) {
    if (!checkedIds.includes(suggestion.invoiceId)) continue
    const cents = Math.min(remainingCents, toCents(suggestion.outstandingAmount))
    if (cents <= 0) {
      overflow = true
      continue
    }
    remainingCents -= cents
    allocations.push({
      invoiceId: suggestion.invoiceId,
      invoiceNumber: suggestion.invoiceNumber,
      amount: centsToAmount(cents),
    })
  }
  const totalCents = allocations.reduce((sum, { amount }) => sum + toCents(amount), 0)
  return { allocations, totalCents, remainingCents, overflow }
}

/** Whole-number match, so RE-2026-001 does not match RE-2026-0010. */
function namesInvoice(referenceText: string | null | undefined, invoiceNumber: string): boolean {
  if (!referenceText || invoiceNumber === '') return false
  const escaped = invoiceNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![0-9])`, 'iu').test(referenceText)
}

/**
 * Named per the backend (INVOICE_NO_IN_REFERENCE also covers spellings like "RE 2026 0006")
 * or literally in the reference text.
 */
function namedSuggestions(
  suggestions: readonly BankSuggestion[],
  referenceText: string | null | undefined,
) {
  const named = suggestions.filter(
    (suggestion) =>
      suggestion.reasons.some((reason) => reason.code === 'INVOICE_NO_IN_REFERENCE') ||
      namesInvoice(referenceText, suggestion.invoiceNumber),
  )
  const sumCents = named.reduce((total, suggestion) => total + toCents(suggestion.outstandingAmount), 0)
  return { named, sumCents }
}

/**
 * Open amounts of at least two named invoices that do not add up to the transfer remainder;
 * a positive difference means the invoices exceed the transfer.
 */
export function findNamedDifference(
  suggestions: readonly BankSuggestion[],
  referenceText: string | null | undefined,
  availableAmount: string | number,
): { sumCents: number; differenceCents: number } | null {
  const { named, sumCents } = namedSuggestions(suggestions, referenceText)
  const differenceCents = sumCents - toCents(availableAmount)
  return named.length < 2 || differenceCents === 0 ? null : { sumCents, differenceCents }
}

/**
 * Best combination: the reference text names at least two of the suggested invoices and their
 * open amounts add up exactly to the transfer remainder.
 */
export function findCombinedInvoiceIds(
  suggestions: readonly BankSuggestion[],
  referenceText: string | null | undefined,
  availableAmount: string | number,
): string[] {
  const { named, sumCents } = namedSuggestions(suggestions, referenceText)
  if (named.length < 2) return []
  return sumCents === toCents(availableAmount) ? named.map((suggestion) => suggestion.invoiceId) : []
}
