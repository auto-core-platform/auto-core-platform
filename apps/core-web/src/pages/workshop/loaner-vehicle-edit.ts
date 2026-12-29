import type { LoanerVehicle } from '@/api/loaner-vehicles'
import { parseEuroToCents } from '@/lib/euro-input'
import { centsToEuroInput } from './loaner-return-cost'

export type LoanerVehicleEditFields = { name: string; rate: string; insurance: string; insuranceValidUntil: string; prepare: boolean; tank: string }

export type LoanerVehicleEditResult =
  | {
      ok: true
      data: { displayName: string; dailyRateCents: number | null; insuranceNote: string | null; insuranceValidUntil: string | null; prepareAfterReturn: boolean; tankLiters: number | null }
    }
  | { ok: false; error: 'nameRequired' | 'rateInvalid' | 'tankInvalid' }

/** Validates the edit form and builds the PATCH body of the vehicle. */
export function buildLoanerVehicleEdit({ name, rate, insurance, insuranceValidUntil, prepare, tank }: LoanerVehicleEditFields): LoanerVehicleEditResult {
  const trimmedRate = rate.trim()
  const cents = trimmedRate ? parseEuroToCents(trimmedRate) : null
  if (!name.trim()) return { ok: false, error: 'nameRequired' }
  if (trimmedRate && cents == null) return { ok: false, error: 'rateInvalid' }
  const liters = tank.trim() ? Number(tank.trim()) : null
  if (liters !== null && !(Number.isInteger(liters) && liters >= 1 && liters <= 300)) {
    return { ok: false, error: 'tankInvalid' }
  }
  return {
    ok: true,
    data: {
      displayName: name.trim(),
      dailyRateCents: cents,
      insuranceNote: insurance.trim() || null,
      insuranceValidUntil: insuranceValidUntil || null,
      prepareAfterReturn: prepare,
      tankLiters: liters,
    },
  }
}

/** The form values of a vehicle when the edit dialog opens. */
export function loanerVehicleEditFields(vehicle: LoanerVehicle): LoanerVehicleEditFields {
  return {
    name: vehicle.displayName,
    rate: vehicle.dailyRateCents == null ? '' : centsToEuroInput(vehicle.dailyRateCents),
    insurance: vehicle.insuranceNote ?? '',
    insuranceValidUntil: vehicle.insuranceValidUntil ?? '',
    prepare: vehicle.prepareAfterReturn,
    tank: vehicle.tankLiters == null ? '' : String(vehicle.tankLiters),
  }
}
