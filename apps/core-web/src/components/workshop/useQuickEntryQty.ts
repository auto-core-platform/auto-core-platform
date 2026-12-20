import { useState } from 'react'
import { validateLineNumber, type LineNumberError } from './line-number-input'

export const NEW_QTY_ERROR_ID = 'task-line-new-qty-error'

/** Quantity of the quick-entry row: kept as typed, an invalid value shows an error and is never corrected. */
export function useQuickEntryQty() {
  const [newQty, setNewQty] = useState('1')
  const [error, setError] = useState<LineNumberError | null>(null)

  function changeQty(value: string) {
    setNewQty(value)
    setError((current) => (current && validateLineNumber('qty', value).ok ? null : current))
  }

  function resetQty(value = '1') {
    setNewQty(value)
    setError(null)
  }

  /** The quantity to add, or null after showing the field error. */
  function validateQty(): number | null {
    const result = validateLineNumber('qty', newQty)
    if (!result.ok) {
      setError(result.error)
      return null
    }
    return result.value
  }

  const inputProps = {
    value: newQty,
    'aria-invalid': error ? (true as const) : undefined,
    'aria-describedby': error ? NEW_QTY_ERROR_ID : undefined,
    onChange: (event: { target: { value: string } }) => changeQty(event.target.value),
  }

  return { newQty, setNewQty, error, resetQty, validateQty, inputProps }
}
