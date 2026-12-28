import { useState } from 'react'

type RequiredField = { id: string; missing: boolean }

/**
 * "Speichern" stays clickable (AUT-3699): a submit with missing fields marks them and moves the focus to the first
 * one in the given order.
 */
export function useRequiredFields() {
  const [attempted, setAttempted] = useState(false)
  /** True when nothing is missing. */
  const check = (fields: RequiredField[]): boolean => {
    const first = fields.find((field) => field.missing)
    if (!first) return true
    setAttempted(true)
    document.getElementById(first.id)?.focus()
    return false
  }
  return { attempted, check }
}
