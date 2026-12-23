import { useState } from 'react'
import { parseLoanerKm } from './loaner-km'
import type { LoanerReturnJump } from './loaner-return-jump'

/** Confirmation of an implausible return distance; a changed reading asks again. */
export function useLoanerReturnJump(odometer: string, jump: LoanerReturnJump | null) {
  // Keyed on the km, not the typed text: the field adds the thousands dot when it loses focus.
  const km = parseLoanerKm(odometer)
  const [confirmedFor, setConfirmedFor] = useState<number | null>(null)
  const [rejected, setRejected] = useState<{ km: number | null; message: string } | null>(null)
  const [missing, setMissing] = useState(false)
  const serverMessage = rejected?.km === km ? rejected.message : null
  const needed = jump !== null || serverMessage !== null
  const confirmed = needed && km !== null && confirmedFor === km

  return {
    jump,
    serverMessage,
    needed,
    confirmed,
    error: missing && needed && !confirmed,
    setConfirmed: (next: boolean) => setConfirmedFor(next ? km : null),
    /** The server asks for the confirmation (e.g. the dialog did not know the hand-over reading). */
    reject: (message: string) => setRejected({ km, message }),
    /** False (and the error shows) while a needed confirmation is missing. */
    validate: () => {
      setMissing(needed && !confirmed)
      return !needed || confirmed
    },
  }
}
