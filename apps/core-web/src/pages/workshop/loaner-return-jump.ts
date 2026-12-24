import { parseLoanerKm } from './loaner-km'
import { LOANER_ODOMETER_JUMP_KM } from './loaner-protocol-validation'

export type LoanerReturnJump = { km: number; days: number }

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Started loan days, at least one (same rule as the cost proposal). */
export function loanerLoanDays(from: string, to: string): number {
  return Math.max(1, Math.ceil((Date.parse(to) - Date.parse(from)) / MS_PER_DAY) || 1)
}

/** The distance when it is implausible for the loan duration (above 1.000 km per day), else null. */
export function findLoanerReturnJump(
  odometer: string,
  odometerOut: number | null | undefined,
  days: number | undefined,
): LoanerReturnJump | null {
  const reading = parseLoanerKm(odometer)
  if (reading === null || odometerOut == null || days === undefined) return null
  const km = reading - odometerOut
  return km > LOANER_ODOMETER_JUMP_KM * days ? { km, days } : null
}
