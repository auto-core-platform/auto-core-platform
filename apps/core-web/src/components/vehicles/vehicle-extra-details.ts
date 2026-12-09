import type { Vehicle } from '@/api/types'
import type { VehicleRegulatoryValues } from './VehicleRegulatorySection'

/** True when an existing vehicle already carries a value in the fields hidden under "Weitere Angaben". */
export function hasVehicleExtraDetails(vehicle?: Vehicle): boolean {
    if (!vehicle) return false
    return [
        vehicle.engine_code,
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
