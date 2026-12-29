import { useState } from 'react'

import type { LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { resolveLoanerRateState, type LoanerRateBase } from './loaner-booking-rate'

/** Null without `customer.read` (the API omits the rate) or while no vehicle is chosen. */
function rateBaseOf(editing: LoanerBooking | null, vehicle: LoanerVehicle | undefined): LoanerRateBase | null {
  const source = editing ?? vehicle
  if (source?.dailyRateCents === undefined) return null
  return { cents: source.dailyRateCents, reason: editing?.dailyRateReason ?? '' }
}

export function useLoanerBookingRate(editing: LoanerBooking | null, vehicle: LoanerVehicle | undefined) {
  const [typed, setTyped] = useState<string | null>(null)
  const [typedReason, setTypedReason] = useState<string | null>(null)
  const base = rateBaseOf(editing, vehicle)
  const state = base ? resolveLoanerRateState(base, typed, typedReason) : null
  return {
    state,
    storedCents: base?.cents,
    problem: state?.problem,
    payload: state?.payload ?? {},
    setText: setTyped,
    setReason: setTypedReason,
  }
}
