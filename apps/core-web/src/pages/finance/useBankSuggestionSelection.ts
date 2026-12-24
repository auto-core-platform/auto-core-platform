import { useCallback, useEffect, useState } from 'react'
import type { BankSuggestion } from '@/api/useBankReconciliation'
import { countTiedTopSuggestions } from '@/components/finance/bank-suggestion-confidence'

/**
 * The one suggestion a confirm would book: the user's pick (click, 1-3), otherwise the best match.
 * Equally good top matches preselect nothing (AUT-2917).
 */
export function useBankSuggestionSelection(transactionId: string | null, suggestions: readonly BankSuggestion[]) {
  const [pickedId, setPickedId] = useState<string | null>(null)
  useEffect(() => setPickedId(null), [transactionId])

  const picked = suggestions.find((suggestion) => suggestion.invoiceId === pickedId) ?? null
  const tiedCount = picked ? 0 : countTiedTopSuggestions(suggestions)
  const selectedSuggestion = picked ?? (tiedCount > 0 ? null : (suggestions[0] ?? null))

  const selectSuggestionIndex = useCallback(
    (index: number) => setPickedId(suggestions[index]?.invoiceId ?? null),
    [suggestions],
  )

  return {
    selectedSuggestion,
    selectedSuggestionIndex: selectedSuggestion ? suggestions.indexOf(selectedSuggestion) : -1,
    isSelectionExplicit: picked !== null,
    tiedCount,
    selectSuggestionIndex,
  }
}
