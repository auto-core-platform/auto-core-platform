
/** The vehicle facts of the Fahrzeugakte that a purchase or trade-in form can take over. */
export type LookupFields = {
  vin: string
  make: string
  model: string
  year: string
  plate: string
  firstRegistrationDate: string
  mileage: string
  color: string
}

/** What a Fahrzeugakte row offers; both the vehicle list and the customer detail return it. */
export type LookupVehicle = {
  id: string
  vin?: string | null
  make: string
  model: string
  year: number
  plate?: string | null
  first_registration_date?: string | null
  mileage?: number | null
  color?: string | null
}

export function lookupFieldsFromVehicle(vehicle: LookupVehicle): LookupFields {
  return {
    vin: vehicle.vin ?? '',
    make: vehicle.make,
    model: vehicle.model,
    year: String(vehicle.year),
    plate: vehicle.plate ?? '',
    firstRegistrationDate: vehicle.first_registration_date?.slice(0, 10) ?? '',
    mileage: vehicle.mileage == null ? '' : String(vehicle.mileage),
    color: vehicle.color ?? '',
  }
}

/**
 * Takes the Akte facts over into a form. A pick (`all`) overwrites every field the form has; a VIN match
 * (`empty`) only fills fields the user left empty. Fields the form does not have are skipped.
 */
export function applyLookupFields<T extends Record<string, string>>(
  current: T,
  fields: LookupFields,
  mode: 'all' | 'empty',
): T {
  const next: Record<string, string> = { ...current }
  for (const [key, value] of Object.entries(fields)) {
    if (!(key in current)) continue
    if (mode === 'all' || current[key].trim() === '') next[key] = value
  }
  return next as T
}

export function normalizeVin(vin: string): string {
  return vin.replace(/\s+/g, '').toUpperCase()
}

export function findVehicleByVin<T extends LookupVehicle>(vehicles: T[], vin: string): T | null {
  const wanted = normalizeVin(vin)
  return vehicles.find((vehicle) => vehicle.vin && normalizeVin(vehicle.vin) === wanted) ?? null
}
