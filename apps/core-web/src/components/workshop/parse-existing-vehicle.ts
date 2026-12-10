import { getErrorBody, getErrorCode } from '../../lib/error-utils'

const VEHICLE_ALREADY_EXISTS_CODE = 'VEHICLE_ALREADY_EXISTS'

export interface ExistingVehicle {
    vehicleId: string
    plate: string
    make: string
    model: string
    ownerName: string
    ownerCustomerId: string
}

/** The vehicle a 409 VEHICLE_ALREADY_EXISTS names, or null for any other error. */
export function parseExistingVehicle(error: unknown): ExistingVehicle | null {
    if (getErrorCode(error) !== VEHICLE_ALREADY_EXISTS_CODE) return null
    const body = getErrorBody(error) as Record<string, unknown> | undefined
    const text = (key: string) => (typeof body?.[key] === 'string' ? (body[key] as string) : '')
    const vehicleId = text('vehicleId')
    if (!vehicleId) return null
    return {
        vehicleId,
        plate: text('plate'),
        make: text('make'),
        model: text('model'),
        ownerName: text('ownerName'),
        ownerCustomerId: text('ownerCustomerId'),
    }
}
