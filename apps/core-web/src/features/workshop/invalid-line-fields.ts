import { useEffect, useSyncExternalStore } from 'react'

/** Line item fields of the open order that show an error right now; the estimate cannot be sent then (AUT-3874). */
const invalidFieldIds = new Set<string>()
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A line field reports itself while it is invalid and drops out when it is fixed or unmounts. */
export function useReportInvalidLineField(inputId: string, invalid: boolean): void {
  useEffect(() => {
    if (!invalid) return
    invalidFieldIds.add(inputId)
    emit()
    return () => {
      invalidFieldIds.delete(inputId)
      emit()
    }
  }, [inputId, invalid])
}

export function hasInvalidLineField(): boolean {
  return invalidFieldIds.size > 0
}

export function useHasInvalidLineField(): boolean {
  return useSyncExternalStore(subscribe, hasInvalidLineField)
}

/** Scrolls to the first invalid line field and focuses it. */
export function focusInvalidLineField(): void {
  const [inputId] = invalidFieldIds
  const input = inputId ? document.getElementById(inputId) : null
  input?.scrollIntoView?.({ block: 'center' })
  input?.focus()
}
