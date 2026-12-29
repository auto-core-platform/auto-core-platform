type VehicleIdentity = { make?: string | null; model?: string | null; year?: number | string | null }

/** AUT-1882: booking-created vehicles have empty make/model and year 0 until completed. */
export function isVehicleIncomplete(vehicle: VehicleIdentity): boolean {
  return !vehicle.make?.trim() || !vehicle.model?.trim() || !(Number(vehicle.year) > 0)
}

/** "Skoda Octavia" also where the model already starts with the make, as in many taken-over master data. */
export function formatMakeModel(make?: string | null, model?: string | null): string {
  const [brand, name] = [make?.trim() ?? '', model?.trim() ?? '']
  const named = `${name} `.toLowerCase().startsWith(`${brand} `.toLowerCase())
  return named ? name : [brand, name].filter(Boolean).join(' ')
}

/** "2018 Golf GTI"; leaves out unknown parts instead of printing `0` or blanks. */
export function formatVehicleLabel(vehicle?: VehicleIdentity | null): string {
  if (!vehicle) return ''
  return [Number(vehicle.year) > 0 ? String(vehicle.year) : '', formatMakeModel(vehicle.make, vehicle.model)]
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
