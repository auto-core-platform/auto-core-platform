import { vehicleYearProblem } from '@/components/vehicles/vehicle-year'
import type { RegisterIntakePayload } from '@/api/types'
import { i18n } from '@/lib/i18n'
import { getErrorBody, getErrorCode, VEHICLE_HAS_ACTIVE_ORDER_CODE } from '@/lib/error-utils'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'

const PICKERL_ORDER_AT_OTHER_SITE_CODE = 'PICKERL_ORDER_AT_OTHER_SITE'

function activeOrderConflictMessage(orderNumber?: string): string {
  if (orderNumber) {
    return i18n.t('orderIntake.activeOrderConflict', { ns: 'workshop', orderNumber })
  }
  return i18n.t('orderIntake.activeOrderConflictNoNumber', { ns: 'workshop' })
}

export type IntakeTab = 'existing' | 'new-vehicle' | 'registration-document'
export type IntakeCustomerMode = 'existing' | 'new'

export interface NewVehicleForm {
  vin: string
  plate: string
  make: string
  model: string
  year: string
}

export interface NewCustomerForm {
  /** AUT-3925: "Privat / Firma"; a company needs its name, the person fields are its optional contact. */
  type: 'PRIVATE' | 'COMPANY'
  companyName: string
  vatId: string
  firstName: string
  lastName: string
  email: string
  phone: string
  /** AUT-2479: a new customer needs the full address. */
  addressStreet: string
  addressZip: string
  addressCity: string
}

/** A §57a order already open at another site: creating one more needs the advisor's confirmation. */
export interface OtherSitePickerlOrder {
  orderNumber: string
  siteName: string
  vehicleId: string
}

export function otherSitePickerlOrderFromError(error: unknown, vehicleId: string): OtherSitePickerlOrder | null {
  if (getErrorCode(error) !== PICKERL_ORDER_AT_OTHER_SITE_CODE) return null
  const body = getErrorBody(error)
  return {
    orderNumber: typeof body?.orderNumber === 'string' ? body.orderNumber : '',
    siteName: typeof body?.siteName === 'string' ? body.siteName : '',
    vehicleId,
  }
}

/** A live order that blocked an intake attempt, shown on the tab that produced it. */
export interface ExistingOrderConflict {
  message: string
  orderId: string
  orderNumber?: string
  /** What a confirmed retry sends: this order and those confirmed before it (AUT-4395); null when no confirmation can help. */
  confirmIds: string[] | null
  vehicleId: string
  tab: IntakeTab
  /** The new-vehicle form the conflict came from; the alert hides once that form differs. */
  formSignature?: string
}

export function emptyVehicleForm(): NewVehicleForm {
  return { vin: '', plate: '', make: '', model: '', year: '' }
}

export function emptyCustomerForm(): NewCustomerForm {
  return { type: 'PRIVATE', companyName: '', vatId: '', firstName: '', lastName: '', email: '', phone: '', addressStreet: '', addressZip: '', addressCity: '' }
}

/** A fuel level is a whole percentage: 0 to 100 (the API refuses anything else). */
export function isFuelLevelInRange(value: string): boolean {
  const number = Number(value)
  return value.trim() !== '' && Number.isInteger(number) && number >= 0 && number <= 100
}

/** Why a typed fuel level is refused: outside 0–100, or a decimal. Null when empty or fine. */
export function fuelLevelProblem(value: string): 'range' | 'whole' | null {
  if (value.trim() === '' || isFuelLevelInRange(value)) return null
  const number = Number(value)
  return Number.isNaN(number) || number < 0 || number > 100 ? 'range' : 'whole'
}

/** True when a fuel level was typed but is outside 0–100 (shown at the field, never changed or sent). */
export function isFuelLevelOutOfRange(value: string): boolean {
  return value.trim() !== '' && !isFuelLevelInRange(value)
}

/** Km and fuel as typed; an empty field stays absent (never 0) and a §57a create sends neither. */
export function buildIntakeValuesPayload(
  odometer: string,
  fuelLevel: string,
  pickerlMode: boolean,
  unreadable: UnreadableReadings = {},
): { odometer?: number; fuelLevel?: number; odometerUnreadable?: true; fuelLevelUnreadable?: true } {
  if (pickerlMode) return {}
  return { ...odometerPayload(odometer, unreadable.odometer), ...fuelPayload(fuelLevel, unreadable.fuel) }
}

/** AUT-3912: ticked "not readable" at intake; then no number is asked for or sent. */
export type UnreadableReadings = { odometer?: boolean; fuel?: boolean }

function odometerPayload(odometer: string, unreadable?: boolean) {
  if (unreadable) return { odometerUnreadable: true as const }
  const value = parseOdometer(odometer).value
  return value !== undefined ? { odometer: value } : {}
}

function fuelPayload(fuelLevel: string, unreadable?: boolean) {
  if (unreadable) return { fuelLevelUnreadable: true as const }
  return isFuelLevelInRange(fuelLevel) ? { fuelLevel: Number(fuelLevel) } : {}
}

export type NewCustomerTextField = Exclude<keyof NewCustomerForm, 'type'>

/** The required fields of a new quick-intake customer that are still blank (name or company name, and Straße, PLZ, Ort). */
export function missingNewCustomerFields(customer: NewCustomerForm): NewCustomerTextField[] {
  const nameFields = customer.type === 'COMPANY' ? (['companyName'] as const) : (['firstName', 'lastName'] as const)
  return [...nameFields, 'addressStreet' as const, 'addressZip' as const, 'addressCity' as const].filter(
    (field) => customer[field].trim() === '',
  )
}

export type CanSubmitInput = {
  tab: IntakeTab
  selectedVehicleId?: string
  selectedVehicleCustomerId?: string
  newVehicle: NewVehicleForm
  newCustomer: NewCustomerForm
  customerMode: IntakeCustomerMode
  selectedCustomerId?: string
  odometer: string
  fuelLevel: string
  /** §57a from the list: km and fuel are not known on the phone, the real intake records them. */
  pickerlMode?: boolean
  /** AUT-2836: a planned order (future appointment): km and fuel may stay empty until the car is accepted. */
  planned?: boolean
  /** AUT-3912 */
  unreadable?: UnreadableReadings
  /** The picked existing customer still lacks names or address (AUT-2479): completed inline first. */
  customerIncomplete?: boolean
}

/** Key below `orderIntake.reason` of the first thing the user must still fix, or null when the order can be created. */
export type IntakeSubmitReason = 'registration' | 'vehicle' | 'noCustomer' | 'vehicleData' | 'vehicleId' | 'make' | 'model' | 'year' | 'customer' | 'incomplete' | 'names' | 'companyName' | 'address' | 'odometer' | 'odometerInvalid' | 'fuel' | 'fuelRange'

/** First missing or wrong field of a new quick-intake vehicle, in form order. */
function newVehicleReason({ vin, plate, make, model, year }: NewVehicleForm): IntakeSubmitReason | null {
  if (!vin.trim() && !plate.trim()) return 'vehicleId'
  if (!make.trim()) return 'make'
  if (!model.trim()) return 'model'
  // The year may stay empty (AUT-2836); a typed one must be plausible.
  return vehicleYearProblem(year) === 'range' ? 'year' : null
}

function intakeValuesReason(input: CanSubmitInput): IntakeSubmitReason | null {
  if (input.pickerlMode) return null
  return odometerReason(input) ?? fuelReason(input)
}

function odometerReason(input: CanSubmitInput): IntakeSubmitReason | null {
  if (input.unreadable?.odometer) return null
  const odometer = parseOdometer(input.odometer)
  if (!odometer.valid) return 'odometerInvalid'
  return odometer.value === undefined && !input.planned ? 'odometer' : null
}

function fuelReason(input: CanSubmitInput): IntakeSubmitReason | null {
  if (input.unreadable?.fuel) return null
  if (isFuelLevelOutOfRange(input.fuelLevel)) return 'fuelRange'
  return input.planned || isFuelLevelInRange(input.fuelLevel) ? null : 'fuel'
}

function selectionReason(input: CanSubmitInput): IntakeSubmitReason | null {
  if (input.tab === 'registration-document') {
    return input.selectedVehicleId ? existingVehicleReason(input) : 'registration'
  }
  if (input.tab === 'existing') return existingVehicleReason(input)
  const vehicleReason = newVehicleReason(input.newVehicle)
  if (vehicleReason) return vehicleReason
  if (input.customerMode === 'existing') return existingCustomerReason(input)
  return newCustomerReason(input.newCustomer)
}

function existingVehicleReason(input: CanSubmitInput): IntakeSubmitReason | null {
  if (!input.selectedVehicleId) return 'vehicle'
  if (!input.selectedVehicleCustomerId) return 'noCustomer'
  return input.customerIncomplete ? 'incomplete' : null
}

function existingCustomerReason(input: CanSubmitInput): IntakeSubmitReason | null {
  if (!input.selectedCustomerId) return 'customer'
  return input.customerIncomplete ? 'incomplete' : null
}

/** First missing field of a new quick-intake customer: the names, then Straße, PLZ, Ort. */
function newCustomerReason(customer: NewCustomerForm): IntakeSubmitReason | null {
  const missing = missingNewCustomerFields(customer)
  if (missing.length === 0) return null
  if (missing.includes('companyName')) return 'companyName'
  return missing.some((field) => field === 'firstName' || field === 'lastName') ? 'names' : 'address'
}

export function intakeSubmitReason(input: CanSubmitInput): IntakeSubmitReason | null {
  return selectionReason(input) ?? intakeValuesReason(input)
}

/**
 * AUT-4044: all empty required fields of the group `intakeSubmitReason` stopped at (new vehicle, or km and fuel),
 * in form order. Customer fields are listed by `useIntakeCustomerIdentity`.
 */
export function missingIntakeFields(input: CanSubmitInput): Array<'vehicleId' | 'make' | 'model' | 'odometer' | 'fuel'> {
  const reason = intakeSubmitReason(input)
  if (reason === 'vehicleId' || reason === 'make' || reason === 'model') {
    const { vin, plate, make, model } = input.newVehicle
    const values = { vehicleId: vin.trim() || plate.trim(), make: make.trim(), model: model.trim() }
    return (['vehicleId', 'make', 'model'] as const).filter((field) => !values[field])
  }
  return reason === 'odometer' && fuelReason(input) === 'fuel' ? ['odometer', 'fuel'] : []
}

export function canSubmitOrder(input: CanSubmitInput): boolean {
  return intakeSubmitReason(input) === null
}

function newCustomerIdentity(customer: NewCustomerForm) {
  const firstName = customer.firstName.trim()
  const lastName = customer.lastName.trim()
  if (customer.type !== 'COMPANY') return { firstName, lastName }
  const vatId = customer.vatId.trim()
  return {
    customerType: 'COMPANY' as const,
    companyName: customer.companyName.trim(),
    ...(vatId ? { vatId } : {}),
    ...(firstName ? { firstName } : {}),
    ...(lastName ? { lastName } : {}),
  }
}

export function buildRegisterPayload(
  newVehicle: NewVehicleForm,
  newCustomer: NewCustomerForm,
  customerMode: IntakeCustomerMode,
  selectedCustomerId?: string,
): RegisterIntakePayload {
  const payload: RegisterIntakePayload = {
    // Plate or VIN is enough (AUT-1948): a blank one is left out so the API never receives "".
    ...(newVehicle.vin.trim() ? { vin: newVehicle.vin.trim() } : {}),
    ...(newVehicle.plate.trim() ? { plate: newVehicle.plate.trim() } : {}),
    make: newVehicle.make.trim(),
    model: newVehicle.model.trim(),
    ...(newVehicle.year.trim() ? { year: Number(newVehicle.year) } : {}),
  }
  if (customerMode === 'existing') {
    payload.customerId = selectedCustomerId
    return payload
  }
  Object.assign(payload, newCustomerIdentity(newCustomer))
  payload.email = newCustomer.email.trim() || undefined
  payload.phone = newCustomer.phone.trim() || undefined
  payload.addressStreet = newCustomer.addressStreet.trim()
  payload.addressZip = newCustomer.addressZip.trim()
  payload.addressCity = newCustomer.addressCity.trim()
  return payload
}

/** The conflict to show for a failed attempt, or null when the error is not a live-order conflict for a known vehicle. */
export function conflictFromError(
  error: unknown,
  attempt: { vehicleId?: string; tab: IntakeTab; formSignature: string; confirmedOpenOrderIds?: string[]; scheduledOrderId?: string },
): ExistingOrderConflict | null {
  const body = getErrorBody(error)
  if (!attempt.vehicleId || getErrorCode(error) !== VEHICLE_HAS_ACTIVE_ORDER_CODE || !body?.orderId) {
    return null
  }
  return {
    message: activeOrderConflictMessage(body.orderNumber),
    orderId: body.orderId,
    orderNumber: body.orderNumber,
    // A refused appointment take-over stays refused with a confirmation: the appointment is no longer scheduled.
    confirmIds: attempt.scheduledOrderId ? null : [...new Set([...(attempt.confirmedOpenOrderIds ?? []), body.orderId])],
    vehicleId: attempt.vehicleId,
    tab: attempt.tab,
    formSignature: attempt.tab === 'new-vehicle' ? attempt.formSignature : undefined,
  }
}

/**
 * A conflict is shown only on the tab that produced it. Existing-tab conflicts must match the selected vehicle,
 * and new-vehicle conflicts must match the form that produced them.
 */
export function visibleConflict(
  conflict: ExistingOrderConflict | null,
  view: { tab: IntakeTab; selectedVehicleId?: string; formSignature: string },
): ExistingOrderConflict | null {
  if (!conflict || conflict.tab !== view.tab) {
    return null
  }
  const matches =
    view.tab === 'new-vehicle'
      ? conflict.formSignature === view.formSignature
      : conflict.vehicleId === view.selectedVehicleId
  return matches ? conflict : null
}
