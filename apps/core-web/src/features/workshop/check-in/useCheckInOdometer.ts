import { useEffect, useState } from 'react'
import { formatOdometer, parseOdometer } from '@/features/tyre-storage/odometer-input'
import { useOdometerConfirm } from '@/features/workshop/use-odometer-confirm'

const toText = (value: number | null) => (value === null ? '' : formatOdometer(String(value)))

/**
 * `opened` is the reading stored when the field got it, `baseline` the one before the current edit,
 * `sent` the one last handed to the draft.
 */
const fieldState = (value: number | null) => ({ text: toText(value), opened: value, baseline: value, sent: value })

/**
 * Typed km of the check-in. Invalid text and a lower reading without confirmation are never saved: the
 * draft then keeps the reading from before the edit, so no half-typed number stays behind. An edit also
 * waits while the last reading is loading, and is taken back if that reading arrives late and is higher.
 * If it cannot be loaded (error, offline) the edit is saved and the field says the reading is missing.
 */
export function useCheckInOdometer({ vehicleId, value, readOnly, onChange }: {
  vehicleId: string
  value: number | null
  readOnly: boolean
  onChange: (value: number | null) => void
}) {
  const [state, setState] = useState(() => fieldState(value))
  // The draft was replaced from outside (load, conflict, offline restore): show what it holds now.
  if (value !== state.sent) setState(fieldState(value))

  const confirmation = useOdometerConfirm(state.text, vehicleId)
  const parsed = parseOdometer(state.text)
  const typed = parsed.value ?? null
  const edited = !readOnly && typed !== state.opened
  const needsConfirm =
    edited && (confirmation.warning === 'lower' || confirmation.warning === 'zero') && !confirmation.confirmed
  const held = !parsed.valid || needsConfirm || (edited && typed !== null && confirmation.isLoading)
  const next = held ? state.baseline : typed
  const pending = !readOnly && (held || typed !== value)

  useEffect(() => {
    if (readOnly || next === value) return
    setState((current) => ({ ...current, sent: next }))
    onChange(next)
  }, [readOnly, next, value, onChange])

  function change(text: string) {
    setState((current) => ({ ...current, text }))
  }

  function confirm() {
    confirmation.confirmIfNeeded()
    setState((current) => ({ ...current, text: toText(typed), baseline: typed }))
  }

  function settle() {
    if (!pending) setState((current) => ({ ...current, text: toText(value), baseline: value }))
  }

  return {
    text: state.text,
    last: confirmation.last,
    lastUnavailable: vehicleId !== '' && !confirmation.last && !confirmation.isLoading,
    warning: readOnly ? null : confirmation.warning,
    confirmed: confirmation.confirmed,
    needsConfirm,
    pending,
    change,
    confirm,
    settle,
  }
}
