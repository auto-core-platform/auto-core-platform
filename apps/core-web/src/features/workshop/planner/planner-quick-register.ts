import {
  emptyCustomerForm,
  emptyVehicleForm,
  missingNewCustomerFields,
  type NewCustomerForm,
  type NewVehicleForm,
} from '@/features/workshop/intake-form'
import { vehicleYearProblem } from '@/components/vehicles/vehicle-year'

export type PlannerQuickRegisterForm = { customer: NewCustomerForm; vehicle: NewVehicleForm }

const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/i

/** Mostly digits with at least 5 of them: a phone number, not a plate. */
function isPhoneLike(value: string): boolean {
  return /^[+\d\s\-/()]+$/.test(value) && value.replace(/\D/g, '').length >= 5
}

/** Spreads the searched term over the form: a 17-char VIN, a plate (has a digit) or a customer name. */
export function quickRegisterPrefill(term: string): PlannerQuickRegisterForm {
  const value = term.trim()
  const customer = emptyCustomerForm()
  const vehicle = emptyVehicleForm()
  if (VIN_PATTERN.test(value)) vehicle.vin = value.toUpperCase()
  else if (isPhoneLike(value)) customer.phone = value
  else if (/\d/.test(value)) vehicle.plate = value.toUpperCase()
  else if (value) {
    const parts = value.split(/\s+/)
    customer.lastName = parts.length > 1 ? parts.slice(1).join(' ') : parts[0]
    customer.firstName = parts.length > 1 ? parts[0] : ''
  }
  return { customer, vehicle }
}

/** Both names, Straße, PLZ, Ort, plate or VIN, make, model and a valid year are what the register endpoint requires for a new customer.
 * First thing still missing in the quick form (key below `orderIntake.reason`), or null when it can be saved. */
export function quickRegisterReason({ customer, vehicle }: PlannerQuickRegisterForm): 'names' | 'address' | 'vehicleData' | null {
  const missing = missingNewCustomerFields(customer)
  if (missing.some((field) => field === 'firstName' || field === 'lastName')) return 'names'
  if (missing.length > 0) return 'address'
  const complete = (vehicle.vin.trim() || vehicle.plate.trim()) && vehicle.make.trim() && vehicle.model.trim()
  return complete && vehicleYearProblem(vehicle.year) === null ? null : 'vehicleData'
}

/** The lookups that warn about an existing record before saving: phone and a plate that was not searched yet. */
export function quickRegisterDuplicateQueries(form: PlannerQuickRegisterForm, searched: string): string[] {
  const phone = form.customer.phone.trim()
  const plate = form.vehicle.plate.trim()
  const queries: string[] = []
  if (phone.replace(/\D/g, '').length >= 5) queries.push(phone)
  if (plate.length >= 3 && plate.toUpperCase() !== searched.trim().toUpperCase()) queries.push(plate)
  return queries
}
