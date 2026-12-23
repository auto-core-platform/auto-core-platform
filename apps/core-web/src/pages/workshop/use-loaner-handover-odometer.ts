import { useEffect, useState } from 'react'
import { useLoanerLastOdometer, type LoanerLastOdometer } from '@/api/loaner-vehicles'
import { formatLoanerKm, parseLoanerKm } from './loaner-km'
import { isLoanerOdometerJump } from './loaner-protocol-validation'

export type LoanerHandOverOdometer = {
  value: string
  setValue: (value: string) => void
  last: LoanerLastOdometer | undefined
  jump: boolean
  jumpConfirmed: boolean
  setJumpConfirmed: (confirmed: boolean) => void
}

/** Hand-over odometer: prefilled with the last known reading, a big jump needs a confirmation. */
export function useLoanerHandOverOdometer(
  booking: { id: string; loanerVehicleId: string } | null,
): LoanerHandOverOdometer {
  const last = useLoanerLastOdometer(booking?.loanerVehicleId)?.data
  const lastKm = last?.odometer ?? null
  const [value, setRawValue] = useState('')
  const [jumpConfirmed, setJumpConfirmed] = useState(false)
  const bookingId = booking?.id

  useEffect(() => {
    setRawValue(lastKm === null ? '' : formatLoanerKm(String(lastKm)))
    setJumpConfirmed(false)
  }, [bookingId, lastKm])

  function setValue(next: string) {
    setRawValue(next)
    // Regrouping the same reading on blur keeps the confirmation.
    if (parseLoanerKm(next) !== parseLoanerKm(value)) setJumpConfirmed(false)
  }

  return { value, setValue, last, jump: isLoanerOdometerJump(value, lastKm), jumpConfirmed, setJumpConfirmed }
}
