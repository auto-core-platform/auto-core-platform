import { useCallback, useEffect, useMemo, useState } from 'react'
import type { BankSuggestion, BankTransactionItem } from '@/api/useBankReconciliation'
import {
  findCombinedInvoiceIds,
  planBankAllocations,
  type BankAllocationPlan,
} from '@/components/finance/bank-suggestion-combination'
import type { ConfirmTarget } from './useBankManualMatch'

/**
 * Multi-select over the suggestion cards. Without an own choice the combined best match (if any)
 * is pre-checked; picking a single suggestion (click, 1-3) returns to the one-invoice flow.
 */
export function useBankSuggestionChecks(params: {
  transactionId: string | null
  suggestions: readonly BankSuggestion[]
  referenceText: string | null | undefined
  availableAmount: string
}) {
  const { transactionId, suggestions, referenceText, availableAmount } = params
  const [override, setOverride] = useState<string[] | null>(null)

  useEffect(() => setOverride(null), [transactionId])

  const combinedIds = useMemo(
    () => findCombinedInvoiceIds(suggestions, referenceText, availableAmount),
    [suggestions, referenceText, availableAmount],
  )
  const checkedIds = useMemo(
    () => (override ?? combinedIds).filter((id) => suggestions.some((s) => s.invoiceId === id)),
    [override, combinedIds, suggestions],
  )
  const plan: BankAllocationPlan = useMemo(
    () => planBankAllocations(suggestions, checkedIds, availableAmount),
    [suggestions, checkedIds, availableAmount],
  )

  const toggle = useCallback(
    (invoiceId: string) =>
      setOverride(
        checkedIds.includes(invoiceId)
          ? checkedIds.filter((id) => id !== invoiceId)
          : [...checkedIds, invoiceId],
      ),
    [checkedIds],
  )
  const reset = useCallback(() => setOverride([]), [])

  return { checkedIds, combinedIds, plan, toggle, reset }
}

export type BankSuggestionChecks = ReturnType<typeof useBankSuggestionChecks>

function multiConfirmTarget(checks: BankSuggestionChecks): ConfirmTarget | null {
  const { allocations, overflow } = checks.plan
  if (allocations.length === 0 || overflow) return null
  return {
    invoiceId: allocations[0].invoiceId,
    invoiceNumber: allocations.map((a) => a.invoiceNumber).join(', '),
    amount: null,
    allocations: allocations.map(({ invoiceId, amount }) => ({ invoiceId, amount })),
  }
}

function singleConfirmTarget(suggestion: BankSuggestion | null): ConfirmTarget | null {
  if (!suggestion) return null
  return { invoiceId: suggestion.invoiceId, invoiceNumber: suggestion.invoiceNumber, amount: null }
}

/** Single pick (click, 1-3) and multi-select over the suggestions, resolved to one confirm target. */
export function useBankSuggestionPicking(params: {
  selectedTx: BankTransactionItem | null
  suggestions: readonly BankSuggestion[]
  selectedSuggestion: BankSuggestion | null
  selectSuggestionIndex: (index: number) => void
  clearManualPick: () => void
}) {
  const { selectedTx, suggestions, selectedSuggestion, selectSuggestionIndex, clearManualPick } = params
  const checks = useBankSuggestionChecks({
    transactionId: selectedTx?.id ?? null,
    suggestions,
    referenceText: selectedTx?.reference_text,
    availableAmount: selectedTx?.unallocated_amount ?? selectedTx?.amount ?? '0',
  })
  const { reset, toggle } = checks
  const selectSuggestion = useCallback(
    (index: number) => {
      clearManualPick()
      reset()
      selectSuggestionIndex(index)
    },
    [clearManualPick, reset, selectSuggestionIndex],
  )
  const toggleSuggestion = useCallback(
    (invoiceId: string) => {
      clearManualPick()
      toggle(invoiceId)
    },
    [clearManualPick, toggle],
  )
  const isMulti = checks.checkedIds.length > 0
  return {
    checks,
    isMulti,
    selectSuggestion,
    toggleSuggestion,
    target: isMulti ? multiConfirmTarget(checks) : singleConfirmTarget(selectedSuggestion),
  }
}
