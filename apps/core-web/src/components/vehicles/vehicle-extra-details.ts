import type { Vehicle } from '@/api/types'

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
