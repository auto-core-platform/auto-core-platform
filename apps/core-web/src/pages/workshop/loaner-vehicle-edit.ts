import type { LoanerVehicle } from '@/api/loaner-vehicles'
import { parseEuroToCents } from '@/lib/euro-input'
import { centsToEuroInput } from './loaner-return-cost'

export type LoanerVehicleEditFields = { name: string; rate: string; insurance: string; prepare: boolean }

export type LoanerVehicleEditResult =
  | {
      ok: true
      data: { displayName: string; dailyRateCents: number | null; insuranceNote: string | null; prepareAfterReturn: boolean }
    }
  | { ok: false; error: 'nameRequired' | 'rateInvalid' }

/** Validates the edit form and builds the PATCH body of the vehicle. */
export function buildLoanerVehicleEdit({ name, rate, insurance, prepare }: LoanerVehicleEditFields): LoanerVehicleEditResult {
  const trimmedRate = rate.trim()
  const cents = trimmedRate ? parseEuroToCents(trimmedRate) : null
  if (!name.trim()) return { ok: false, error: 'nameRequired' }
  if (trimmedRate && cents == null) return { ok: false, error: 'rateInvalid' }
  return {
    ok: true,
    data: {
      displayName: name.trim(),
      dailyRateCents: cents,
      insuranceNote: insurance.trim() || null,
      prepareAfterReturn: prepare,
    },
  }
}

/** The form values of a vehicle when the edit dialog opens. */
export function loanerVehicleEditFields(vehicle: LoanerVehicle): LoanerVehicleEditFields {
  return {
    name: vehicle.displayName,
    rate: vehicle.dailyRateCents == null ? '' : centsToEuroInput(vehicle.dailyRateCents),
    insurance: vehicle.insuranceNote ?? '',
    prepare: vehicle.prepareAfterReturn,
  }
}
