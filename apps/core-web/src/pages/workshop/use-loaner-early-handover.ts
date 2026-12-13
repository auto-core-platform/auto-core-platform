import { useEffect, useState } from 'react'

/** A hand-over this long before the planned start needs a confirmation (mirrors the API). */
const LOANER_EARLY_HANDOVER_THRESHOLD_MS = 2 * 60 * 60 * 1000

export type LoanerEarlyHandover = {
  early: boolean
  plannedFrom: string
  confirmed: boolean
  setConfirmed: (confirmed: boolean) => void
}

export function isEarlyLoanerHandover(plannedFrom: string, now: number): boolean {
  return new Date(plannedFrom).getTime() - now > LOANER_EARLY_HANDOVER_THRESHOLD_MS
}

/** Early hand-over: the start moves to now, which the user has to confirm. */
export function useLoanerEarlyHandover(booking: { id: string; plannedFrom: string }): LoanerEarlyHandover {
  const [now] = useState(() => Date.now())
  const [confirmed, setConfirmed] = useState(false)
  useEffect(() => setConfirmed(false), [booking.id])
  return { early: isEarlyLoanerHandover(booking.plannedFrom, now), plannedFrom: booking.plannedFrom, confirmed, setConfirmed }
}
