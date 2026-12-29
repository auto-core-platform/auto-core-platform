import { useState } from 'react'

import { needsLongPeriodConfirm, proposedHandOverEnd, toLocalDateTimeInput } from './loaner-datetime'
import { useLongPeriodConfirmation } from './use-long-period-confirmation'

/** New planned end of a hand-over at or after the old one (mirrors the API). */
export function useLoanerHandOverEnd(booking: { plannedFrom: string; plannedTo: string }, handedOverAt: string | undefined) {
  const [openedAt] = useState(() => Date.now())
  const [now, setNow] = useState(openedAt)
  const [proposal] = useState(() => proposedHandOverEnd(booking.plannedFrom, booking.plannedTo, openedAt))
  const [value, setValue] = useState(proposal)
  const [confirmed, setConfirmed] = useLongPeriodConfirmation(value)
  const [showError, setShowError] = useState(false)
  const isLate = (at: number) => new Date(handedOverAt ?? at).getTime() >= new Date(booking.plannedTo).getTime()
  const late = isLate(now)
  const inFuture = (at: number) => new Date(value).getTime() > at
  const needsConfirm =
    late &&
    needsLongPeriodConfirm(
      // The car leaves now: a late pickup does not count the days nobody had it.
      { from: handedOverAt ?? new Date(now).toISOString(), to: value },
      { from: booking.plannedFrom, to: booking.plannedTo },
    )

  return {
    late,
    previousEnd: booking.plannedTo,
    value,
    setValue: (next: string) => {
      setShowError(false)
      setValue(next)
    },
    min: toLocalDateTimeInput(new Date(openedAt).toISOString()),
    invalid: showError && !inFuture(now),
    needsConfirm,
    unconfirmed: showError && needsConfirm && !confirmed,
    confirmed,
    setConfirmed,
    dirty: confirmed || value !== proposal,
    payload: () =>
      late ? { plannedTo: new Date(value).toISOString(), confirmLongPeriod: (needsConfirm && confirmed) || undefined } : {},
    validate: () => {
      const savedAt = Date.now()
      setNow(savedAt)
      setShowError(true)
      // Turned late while the dialog was open: show the field before anything is saved.
      if (!isLate(savedAt)) return true
      return late && inFuture(savedAt) && (!needsConfirm || confirmed)
    },
  }
}

export type LoanerHandOverEnd = ReturnType<typeof useLoanerHandOverEnd>
