import { useState } from 'react'
import { formatOdometer, parseOdometer } from '@/features/tyre-storage/odometer-input'
import { odometerWarning } from '@/features/workshop/odometer-plausibility'
import { useOdometerConfirm } from '@/features/workshop/use-odometer-confirm'

const toText = (value: number | null) => (value === null ? '' : formatOdometer(String(value)))

/** `baseline` is the reading before the current edit, `sent` the one last handed to the draft. */
const fieldState = (value: number | null) => ({ text: toText(value), baseline: value, sent: value })

/**
 * Typed km of the check-in. Invalid text and a lower reading without confirmation are never saved: the
 * draft then keeps the reading from before the edit, so no half-typed number stays behind.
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
  const pending = !readOnly && (!parsed.valid || typed !== value)

  function send(text: string, next: number | null, baseline: number | null) {
    setState({ text, baseline, sent: next })
    if (next !== value) onChange(next)
  }

  function change(text: string) {
    const input = parseOdometer(text)
    const next = input.value ?? null
    const lower = odometerWarning(input.value, confirmation.last, new Date()) === 'lower'
    const accepted = input.valid && (!lower || next === state.baseline)
    send(text, accepted ? next : state.baseline, state.baseline)
  }

  function confirm() {
    confirmation.confirmIfNeeded()
    send(toText(typed), typed, typed)
  }

  function settle() {
    if (!pending) setState(fieldState(value))
  }

  return {
    text: state.text,
    last: confirmation.last,
    warning: readOnly ? null : confirmation.warning,
    confirmed: confirmation.confirmed,
    needsConfirm: pending && confirmation.warning === 'lower',
    pending,
    change,
    confirm,
    settle,
  }
}
