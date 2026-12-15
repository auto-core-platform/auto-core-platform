import { useEffect } from 'react'
import type { PickerlNextSuggestion } from './pickerl-suggestion'

type FormDefaults = { inspectedOn: string; dueYear: string; dueMonth: string }

type PickerlFormSyncOptions = {
  open: boolean
  initialInspectedOn?: string
  /** Server suggestion computed for the current inspection date, if any. */
  applied: PickerlNextSuggestion | null
  dueEdited: boolean
  /** No suggestion basis (first registration missing): leave year and month empty instead of a default. */
  clearDue?: boolean
  defaults: (initialInspectedOn?: string) => FormDefaults
  setters: {
    setInspectedOn: (value: string) => void
    setDueYear: (value: string) => void
    setDueMonth: (value: string) => void
    setStationName: (value: string) => void
    setNotes: (value: string) => void
    setDueEdited: (value: boolean) => void
  }
  onReset: () => void
}

/** Resets the "Neue Plakette eintragen" form each time the dialog opens and applies the suggested due month until the user edits it. */
export function usePickerlFormSync({
  open,
  initialInspectedOn,
  applied,
  dueEdited,
  clearDue = false,
  defaults,
  setters,
  onReset,
}: PickerlFormSyncOptions) {
  const { setInspectedOn, setDueYear, setDueMonth, setStationName, setNotes, setDueEdited } = setters

  useEffect(() => {
    if (!open) {
      return
    }
    const initial = defaults(initialInspectedOn)
    setInspectedOn(initial.inspectedOn)
    setDueYear(initial.dueYear)
    setDueMonth(initial.dueMonth)
    setStationName('')
    setNotes('')
    setDueEdited(false)
    onReset()
  }, [open, initialInspectedOn, defaults, setInspectedOn, setDueYear, setDueMonth, setStationName, setNotes, setDueEdited, onReset])

  useEffect(() => {
    if (!open || dueEdited) {
      return
    }
    if (applied) {
      setDueYear(String(applied.year))
      setDueMonth(String(applied.month))
    } else if (clearDue) {
      setDueYear('')
      setDueMonth('')
    }
  }, [open, dueEdited, applied, clearDue, setDueYear, setDueMonth])
}
