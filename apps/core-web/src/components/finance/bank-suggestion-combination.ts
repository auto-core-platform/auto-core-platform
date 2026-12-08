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

/**
 * Best combination: the reference text names at least two of the suggested invoices and their
 * open amounts add up exactly to the transfer remainder.
 */
export function findCombinedInvoiceIds(
  suggestions: readonly BankSuggestion[],
  referenceText: string | null | undefined,
  availableAmount: string | number,
): string[] {
  const reference = referenceText?.toLowerCase() ?? ''
  const named = suggestions.filter(
    (suggestion) =>
      suggestion.invoiceNumber !== '' && reference.includes(suggestion.invoiceNumber.toLowerCase()),
  )
  if (named.length < 2) return []
  const sum = named.reduce((total, suggestion) => total + toCents(suggestion.outstandingAmount), 0)
  return sum === toCents(availableAmount) ? named.map((suggestion) => suggestion.invoiceId) : []
}
