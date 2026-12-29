import { useEffect, useState } from 'react'

/** A hand-over this long before the planned start needs a confirmation (mirrors the API). */
const LOANER_EARLY_HANDOVER_THRESHOLD_MS = 2 * 60 * 60 * 1000

export type LoanerEarlyHandover = {
  early: boolean
  plannedFrom: string
  confirmed: boolean
  setConfirmed: (confirmed: boolean) => void
  /** A save was tried without the confirmation. */
  error: boolean
  validate: () => boolean
}

export function isEarlyLoanerHandover(plannedFrom: string, now: number): boolean {
  return new Date(plannedFrom).getTime() - now > LOANER_EARLY_HANDOVER_THRESHOLD_MS
}

/** Early hand-over: the start moves to now, which the user has to confirm. */
export function useLoanerEarlyHandover(booking: { id: string; plannedFrom: string }): LoanerEarlyHandover {
  const [now] = useState(() => Date.now())
  const [confirmed, setConfirmed] = useState(false)
  const [showError, setShowError] = useState(false)
  useEffect(() => setConfirmed(false), [booking.id])
  const early = isEarlyLoanerHandover(booking.plannedFrom, now)
  const unconfirmed = early && !confirmed
  return {
    early,
    plannedFrom: booking.plannedFrom,
    confirmed,
    setConfirmed,
    error: showError && unconfirmed,
    validate: () => {
      setShowError(unconfirmed)
      return !unconfirmed
    },
  }
}
