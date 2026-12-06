import { useEffect, type RefObject } from 'react'
import type { PurchaseBillFormModel } from '../form-model'

/** Closes the suggestion list on outside click or Escape; centres the quick entry while it is open (phones). */
export function useQuickEntryDismiss(
  form: PurchaseBillFormModel,
  quickEntryRef: RefObject<HTMLDivElement | null>,
  suggestionsOpen: boolean,
) {
  const { setShowSuggestions } = form
  useEffect(() => {
    if (suggestionsOpen && window.matchMedia('(max-width: 639px)').matches) {
      quickEntryRef.current?.scrollIntoView({ block: 'center' })
    }
  }, [quickEntryRef, suggestionsOpen])

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (!quickEntryRef.current?.contains(event.target as Node)) setShowSuggestions(false)
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowSuggestions(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [quickEntryRef, setShowSuggestions])
}
