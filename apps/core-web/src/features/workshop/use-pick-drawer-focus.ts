import { useEffect, useRef, type RefObject } from 'react'

/** Delayed focus moves of the pick drawer: never out of a quantity field someone is already typing or scanning in. */
export function focusUnlessEditing(target: HTMLElement | null) {
  const active = document.activeElement
  if (active instanceof HTMLInputElement && active.dataset.pickQuantity && active.form === target?.closest('form')) return
  target?.focus()
}

/**
 * Focus of the pick drawer: the scan field once a tote is set, the tote picker until then.
 * It moves when that field is there (the picker waits for the locations), once per opening and tote.
 */
export function usePickDrawerFocus({
  open,
  toteId,
  isPickerLoading,
  scanInputRef,
  toteTriggerRef,
}: {
  open: boolean
  toteId: string | null
  isPickerLoading: boolean
  scanInputRef: RefObject<HTMLInputElement | null>
  toteTriggerRef: RefObject<HTMLButtonElement | null>
}) {
  const focusedToteRef = useRef<string | null | undefined>(undefined)
  const isFieldMissing = !toteId && isPickerLoading

  useEffect(() => {
    if (!open || isFieldMissing || focusedToteRef.current === toteId) return

    // Deferred so the sheet's own autofocus on opening runs first.
    const focusTimer = window.setTimeout(() => {
      focusedToteRef.current = toteId
      focusUnlessEditing(toteId ? scanInputRef.current : toteTriggerRef.current)
    }, 20)

    return () => window.clearTimeout(focusTimer)
  }, [open, toteId, isFieldMissing, scanInputRef, toteTriggerRef])
}
