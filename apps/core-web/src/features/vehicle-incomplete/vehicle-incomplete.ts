type VehicleIdentity = { make?: string | null; model?: string | null; year?: number | string | null }

/** AUT-1882: booking-created vehicles have empty make/model and year 0 until completed. */
export function isVehicleIncomplete(vehicle: VehicleIdentity): boolean {
  return !vehicle.make?.trim() || !vehicle.model?.trim() || !(Number(vehicle.year) > 0)
}

/** "2018 Golf GTI"; leaves out unknown parts instead of printing `0` or blanks. */
export function formatVehicleLabel(vehicle?: VehicleIdentity | null): string {
  if (!vehicle) return ''
  return [Number(vehicle.year) > 0 ? String(vehicle.year) : '', vehicle.make?.trim(), vehicle.model?.trim()]
    .filter(Boolean)
    .join(' ')
}

/** Joins non-empty parts with " · " so an unknown vehicle label leaves no dangling separators. */
export function joinLabelParts(parts: ReadonlyArray<string | null | undefined>): string {
  return parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' · ')
}
