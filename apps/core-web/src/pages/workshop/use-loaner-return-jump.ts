import { useState } from 'react'
import type { LoanerReturnJump } from './loaner-return-jump'

/** Confirmation of an implausible return distance; a changed reading asks again. */
export function useLoanerReturnJump(odometer: string, jump: LoanerReturnJump | null) {
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null)
  const [rejected, setRejected] = useState<{ odometer: string; message: string } | null>(null)
  const [missing, setMissing] = useState(false)
  const serverMessage = rejected?.odometer === odometer ? rejected.message : null
  const needed = jump !== null || serverMessage !== null
  const confirmed = needed && confirmedFor === odometer

  return {
    jump,
    serverMessage,
    needed,
    confirmed,
    error: missing && needed && !confirmed,
    setConfirmed: (next: boolean) => setConfirmedFor(next ? odometer : null),
    /** The server asks for the confirmation (e.g. the dialog did not know the hand-over reading). */
    reject: (message: string) => setRejected({ odometer, message }),
    /** False (and the error shows) while a needed confirmation is missing. */
    validate: () => {
      setMissing(needed && !confirmed)
      return !needed || confirmed
    },
  }
}
