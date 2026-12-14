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
  vehicleId: string
  tab: IntakeTab
  /** The new-vehicle form the conflict came from; the alert hides once that form differs. */
  formSignature?: string
}

export function emptyVehicleForm(): NewVehicleForm {
  return { vin: '', plate: '', make: '', model: '', year: '' }
}

export function emptyCustomerForm(): NewCustomerForm {
  return { firstName: '', lastName: '', email: '', phone: '', addressStreet: '', addressZip: '', addressCity: '' }
}

function isCapturedNumber(value: string): boolean {
  return value.trim() !== '' && Number(value) >= 0
}

/** Km and fuel as typed; an empty field stays absent (never 0) and a §57a create sends neither. */
export function buildIntakeValuesPayload(
  odometer: string,
  fuelLevel: string,
  pickerlMode: boolean,
): { odometer?: number; fuelLevel?: number } {
  if (pickerlMode) return {}
  const parsedOdometer = parseOdometer(odometer).value
  return {
    ...(parsedOdometer !== undefined ? { odometer: parsedOdometer } : {}),
    ...(fuelLevel.trim() !== '' ? { fuelLevel: Number(fuelLevel) } : {}),
  }
}

/** The required fields of a new quick-intake customer that are still blank (names and Straße, PLZ, Ort). */
export function missingNewCustomerFields(customer: NewCustomerForm): (keyof NewCustomerForm)[] {
  return (['firstName', 'lastName', 'addressStreet', 'addressZip', 'addressCity'] as const).filter(
    (field) => customer[field].trim() === '',
  )
}

export function canSubmitOrder(input: {
  tab: IntakeTab
  selectedVehicleCustomerId?: string
  newVehicle: NewVehicleForm
  newCustomer: NewCustomerForm
  customerMode: IntakeCustomerMode
  selectedCustomerId?: string
  odometer: string
  fuelLevel: string
  /** §57a from the list: km and fuel are not known on the phone, the real intake records them. */
  pickerlMode?: boolean
  /** The picked existing customer still lacks names or address (AUT-2479): completed inline first. */
  customerIncomplete?: boolean
}): boolean {
  const intakeValid = input.pickerlMode || (parseOdometer(input.odometer).value !== undefined && isCapturedNumber(input.fuelLevel))
  if (input.tab === 'existing') {
    return Boolean(input.selectedVehicleCustomerId) && intakeValid && !input.customerIncomplete
  }

  const { newVehicle, newCustomer } = input
  const vehicleValid =
    Boolean((newVehicle.vin.trim() || newVehicle.plate.trim()) && newVehicle.make.trim() && newVehicle.model.trim()) &&
    vehicleYearProblem(newVehicle.year) === null
  if (!vehicleValid || !intakeValid) {
    return false
  }
  if (input.customerMode === 'existing') {
    return Boolean(input.selectedCustomerId) && !input.customerIncomplete
  }
  return missingNewCustomerFields(newCustomer).length === 0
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
    year: Number(newVehicle.year),
  }
  if (customerMode === 'existing') {
    payload.customerId = selectedCustomerId
    return payload
  }
  payload.firstName = newCustomer.firstName.trim()
  payload.lastName = newCustomer.lastName.trim()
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
  attempt: { vehicleId?: string; tab: IntakeTab; formSignature: string },
): ExistingOrderConflict | null {
  const body = getErrorBody(error)
  if (!attempt.vehicleId || getErrorCode(error) !== VEHICLE_HAS_ACTIVE_ORDER_CODE || !body?.orderId) {
    return null
  }
  return {
    message: activeOrderConflictMessage(body.orderNumber),
    orderId: body.orderId,
    orderNumber: body.orderNumber,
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
