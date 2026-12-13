import { getErrorBody, getErrorCode } from '@/lib/error-utils'

export const VEHICLE_OWNER_MISMATCH_CODE = 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH'

export type OwnerConflictVehicle = { id: string; plate: string | null; label: string | null; ownerName: string | null }

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** The vehicle a 409 owner mismatch names (AUT-2330); null for every other error. */
export function parseOwnerConflict(error: unknown): OwnerConflictVehicle | null {
  if (getErrorCode(error) !== VEHICLE_OWNER_MISMATCH_CODE) return null
  const vehicle = (getErrorBody(error) as { vehicle?: Record<string, unknown> } | undefined)?.vehicle
  if (!vehicle || typeof vehicle.id !== 'string') return null
  return {
    id: vehicle.id,
    plate: textOrNull(vehicle.plate),
    label: textOrNull(vehicle.label),
    ownerName: textOrNull(vehicle.ownerName),
  }
}
