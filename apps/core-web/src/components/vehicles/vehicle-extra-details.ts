import type { VehicleRegulatoryValues } from './VehicleRegulatorySection'
import { hasEngine, isPowerKwInput } from './vehicle-technical'

type ExtraDetailFields = {
    engine_code?: string | null
    first_registration_date?: string | null
    co2_wltp_g_km?: number | null
    co2_nedc_g_km?: number | null
    typenschein_no?: string | null
    nova_class?: string | null
    emission_class?: string | null
    pickerl_annual?: boolean | null
    vehicle_type?: string | null
    fuel_type?: string | null
    power_kw?: number | null
    color?: string | null
    national_code?: string | null
}

/** True when a vehicle already carries a value in the fields hidden under "Weitere Angaben". */
export function hasVehicleExtraDetails(vehicle?: ExtraDetailFields): boolean {
    if (!vehicle) return false
    if (vehicle.pickerl_annual) return true
    return [
        vehicle.engine_code,
        vehicle.vehicle_type,
        vehicle.fuel_type,
        vehicle.power_kw,
        vehicle.color,
        vehicle.national_code,
        vehicle.first_registration_date,
        vehicle.co2_wltp_g_km,
        vehicle.co2_nedc_g_km,
        vehicle.typenschein_no,
        vehicle.nova_class,
        vehicle.emission_class,
    ].some((value) => value !== null && value !== undefined && value !== '')
}

export type Co2Field = 'co2_wltp_g_km' | 'co2_nedc_g_km'
export type Co2Errors = Partial<Record<Co2Field, true>>

/** Mirrors the server range check (whole number, 0-600) so the error shows at the field. */
export function findCo2Errors(values: VehicleRegulatoryValues): Co2Errors {
    const errors: Co2Errors = {}
    for (const field of ['co2_wltp_g_km', 'co2_nedc_g_km'] as const) {
        const value = values[field]
        if (value !== null && value !== undefined && !(Number.isInteger(value) && value >= 0 && value <= 600)) {
            errors[field] = true
        }
    }
    return errors
}

export type DetailErrors = Co2Errors & { power_kw?: true }

/**
 * Checks everything under "Weitere Angaben" on save. Field rules do not run while the section is closed,
 * so an invalid power value would otherwise be sent as empty.
 */
export function findDetailErrors(
  values: VehicleRegulatoryValues,
  motor: { vehicle_type: string; power_kw: string },
): DetailErrors {
  const errors: DetailErrors = findCo2Errors(values)
  if (hasEngine(motor.vehicle_type) && !isPowerKwInput(motor.power_kw)) errors.power_kw = true
  return errors
}
