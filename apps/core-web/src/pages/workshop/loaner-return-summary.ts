import type { LoanerBooking } from '@/api/loaner-vehicles'
import { parseLoanerKm } from './loaner-km'

/** Booking handed to the return dialog: callers that only know the id (order detail) omit the hand-over values. */
export type LoanerReturnTarget = Pick<LoanerBooking, 'id'> & Partial<LoanerBooking>

export type LoanerReturnDiff = {
  drivenKm: number | null
  /** Positive = less fuel at return than at hand-over. */
  fuelLessBy: number | null
  newDamage: boolean
}

function toNumber(raw: string): number | null {
  if (raw.trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

/** Live comparison of the return input against the hand-over values. */
export function computeLoanerReturnDiff(input: {
  odometerOut: number | null
  fuelOut: number | null
  damageNotesOut: string | null
  odometer: string
  fuel: string
  damageNotes: string
}): LoanerReturnDiff {
  const odometer = parseLoanerKm(input.odometer)
  const fuel = toNumber(input.fuel)
  const drivenKm = odometer != null && input.odometerOut != null && odometer >= input.odometerOut ? odometer - input.odometerOut : null
  const fuelLessBy = fuel != null && input.fuelOut != null && fuel < input.fuelOut ? input.fuelOut - fuel : null
  const damageIn = input.damageNotes.trim()
  const newDamage = damageIn !== '' && damageIn !== (input.damageNotesOut ?? '').trim()
  return { drivenKm, fuelLessBy, newDamage }
}
