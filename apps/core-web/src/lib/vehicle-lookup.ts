import type { VehicleListApiRow } from '@/api/vehicles'
import type { Customer } from '@/api/types'

/** The vehicle facts of the Fahrzeugakte that a purchase or trade-in form can take over. */
export type LookupFields = {
  vin: string
  make: string
  model: string
  year: string
  plate: string
  firstRegistrationDate: string
}

export function lookupFieldsFromVehicle(vehicle: VehicleListApiRow): LookupFields {
  return {
    vin: vehicle.vin ?? '',
    make: vehicle.make,
    model: vehicle.model,
    year: String(vehicle.year),
    plate: vehicle.plate ?? '',
    firstRegistrationDate: vehicle.first_registration_date?.slice(0, 10) ?? '',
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

/** The text that finds a customer's vehicles: the list search matches names, the owner is checked afterwards. */
export function customerSearchTerm(customer: Customer | null): string {
  if (!customer) return ''
  return (customer.type === 'COMPANY' ? customer.company_name : customer.last_name)?.trim() ?? ''
}

export function normalizeVin(vin: string): string {
  return vin.replace(/\s+/g, '').toUpperCase()
}

export function findVehicleByVin(vehicles: VehicleListApiRow[], vin: string): VehicleListApiRow | null {
  const wanted = normalizeVin(vin)
  return vehicles.find((vehicle) => vehicle.vin && normalizeVin(vehicle.vin) === wanted) ?? null
}
