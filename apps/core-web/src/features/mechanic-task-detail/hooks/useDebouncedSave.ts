import { useCallback, useRef } from 'react'
import { DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS } from '../constants'

/** The one pending autosave: scheduling again replaces it. */
export function useDebouncedSave() {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancelPendingSave = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const scheduleSave = useCallback((save: () => void) => {
    cancelPendingSave()
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      save()
    }, DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
  }, [cancelPendingSave])

  return { cancelPendingSave, scheduleSave }
}
