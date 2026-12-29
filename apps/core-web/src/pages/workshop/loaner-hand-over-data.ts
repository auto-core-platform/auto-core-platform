import type { HandOverLoanerBookingPayload } from '@/api/loaner-vehicles'
import { formatLoanerKm, parseLoanerKm } from './loaner-km'

/** The odometer field differs from the value it was filled with. */
export function isOdometerTouched(value: string, lastOdometer: number | null | undefined): boolean {
  return formatLoanerKm(value) !== formatLoanerKm(String(lastOdometer ?? ''))
}

/** Request body of a validated hand-over protocol; empty optional fields are left out. */
export function buildLoanerHandOverData(input: {
  time: { iso: HandOverLoanerBookingPayload['handedOverAt']; timeReason: HandOverLoanerBookingPayload['timeReason'] }
  odometer: { value: string; jumpConfirmed: boolean }
  fuel: string
  licenceChecked: boolean
  early: boolean
  damageNotes: string
  drivers: Pick<HandOverLoanerBookingPayload, 'drivers' | 'abroadAllowed' | 'abroadCountries'>
  newDamages: HandOverLoanerBookingPayload['newDamages']
  /** The new planned end of a late hand-over; empty when none is needed. */
  newEnd: Pick<HandOverLoanerBookingPayload, 'plannedTo' | 'confirmLongPeriod'>
}): HandOverLoanerBookingPayload {
  return {
    handedOverAt: input.time.iso,
    timeReason: input.time.timeReason,
    odometerOut: parseLoanerKm(input.odometer.value) as number,
    confirmOdometerJump: input.odometer.jumpConfirmed || undefined,
    fuelOut: Number(input.fuel),
    driverLicenceChecked: input.licenceChecked,
    confirmEarlyHandover: input.early || undefined,
    damageNotesOut: input.damageNotes.trim() || undefined,
    ...input.drivers,
    ...input.newEnd,
    newDamages: input.newDamages,
  }
}
