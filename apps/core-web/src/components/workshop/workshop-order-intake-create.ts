import type { WorkshopOrder } from '@/api/types'
import { customerMatchFromError, type CustomerMatchCandidate, type CustomerMatchChoice } from './QuickRegisterCustomerMatch'
import {
  buildRegisterPayload,
  conflictFromError,
  type ExistingOrderConflict,
  otherSitePickerlOrderFromError,
  type NewCustomerForm,
  type OtherSitePickerlOrder,
  type NewVehicleForm,
} from '@/features/workshop/intake-form'
import { getErrorMessage } from '@/lib/error-utils'
import { parseExistingVehicle } from './parse-existing-vehicle'

type ExistingVehicle = {
  id: string
  year: number | string
  make: string
  model: string
  customer: WorkshopOrder['customer']
}

export type CreateOrderPayload = {
  customerId: string
  vehicleId: string
  odometer?: number
  fuelLevel?: number
  /** AUT-3912 */
  odometerUnreadable?: boolean
  fuelLevelUnreadable?: boolean
  /** Only set for a planned order (future appointment, AUT-2836). */
  status?: 'SCHEDULED'
  reportedIssue?: string
  notes?: string
  /** The appointment texts the sent ones were based on (AUT-3906). */
  expectedReportedIssue?: string
  expectedNotes?: string
  createPickerlTask?: boolean
  confirmPickerlOtherSite?: boolean
  /** AUT-3922: the due §57a ticked at intake; the car is here. */
  pickerlWithIntake?: boolean
  /** The advisor's decision on the vehicle's appointment (AUT-1955). */
  scheduledOrderId?: string
  createSeparate?: boolean
  /** Open orders the advisor was warned about and confirmed (AUT-4395). */
  confirmedOpenOrderIds?: string[]
  /** Structured intake commitments (AUT-1962). */
  pickupPromisedAt?: string
  callbackPhone?: string
  approvalLimitCents?: number
}

type CreateOrderFn = (payload: CreateOrderPayload) => Promise<{ id: string; order_number?: string }>

export type IntakeCreateMessages = {
  selectVehicle: string
  selectCustomer: string
  noCustomerLinked: string
  pickerlOpened: string
  orderCreated: string
  createFailed: string
  phoneSaveFailed: string
}

type IntakeCreateDeps = {
  activeTab: 'existing' | 'new-vehicle' | 'registration-document'
  selectedVehicle: ExistingVehicle | null
  selectedCustomer: { id: string } | null
  customerMode: 'existing' | 'new'
  newVehicle: NewVehicleForm
  newCustomer: NewCustomerForm
  orderPayload: Omit<CreateOrderPayload, 'customerId' | 'vehicleId'>
  pickerlMode: boolean
  isCurrentAttempt: () => boolean
  formSignature: string
  messages: IntakeCreateMessages
  /** Success text when the order was an accepted appointment; undefined for a new order. */
  acceptedOrderMessage?: (orderNumber: string) => string | undefined
  /** Set when the advisor answered the email-match prompt (AUT-1943). */
  customerChoice?: CustomerMatchChoice
  /** Set when the advisor confirmed a second §57a order although one is open at another site. */
  confirmPickerlOtherSite?: boolean
  registerVehicle: (payload: ReturnType<typeof buildRegisterPayload>) => Promise<ExistingVehicle>
  /** Saves the phone the advisor confirmed for the customer picked in the email-match prompt (AUT-2403). */
  updateCustomerPhone: (customerId: string, phone: string) => Promise<unknown>
  createOrder: CreateOrderFn
  notify: {
    toastSuccess: (message: string) => void
    onNavigateCreated: (orderId: string, message: string, orderNumber?: string) => void
    toastError: (message: string) => void
    /** The VIN already belongs to this vehicle: the dialog can continue with it instead of registering. */
    onVehicleExists: (vehicleId: string) => void
    onConflict: (conflict: ExistingOrderConflict) => void
    onOtherSitePickerlOrder: (order: OtherSitePickerlOrder) => void
    onCustomerMatch: (candidate: CustomerMatchCandidate) => void
    /** A refused create: the dialog stays open with its inputs and shows the reason. */
    onCreateFailed: (error: unknown) => void
  }
}

export async function submitWorkshopIntakeOrder(deps: IntakeCreateDeps): Promise<void> {
  let vehicle: ExistingVehicle | undefined
  try {
    vehicle = await resolveIntakeVehicle(deps)
  } catch (error) {
    // Registering the vehicle failed before any order exists: report it, create nothing, leave the dialog open.
    const candidate = customerMatchFromError(error)
    if (candidate) {
      deps.notify.onCustomerMatch(candidate)
      return
    }
    const existing = parseExistingVehicle(error)
    if (existing) deps.notify.onVehicleExists(existing.vehicleId)
    deps.notify.toastError(getErrorMessage(error, deps.messages.createFailed))
    return
  }
  if (!vehicle) return
  await createResolvedIntakeOrder(vehicle, deps)
}

async function resolveIntakeVehicle(deps: IntakeCreateDeps): Promise<ExistingVehicle | undefined> {
  if (deps.activeTab === 'new-vehicle') return registeredVehicleForIntake(deps)
  // On the Zulassungsschein tab the selected vehicle is the one the document was confirmed for (AUT-3910).
  return existingVehicleForIntake(deps)
}

function existingVehicleForIntake(deps: IntakeCreateDeps): ExistingVehicle | undefined {
  if (!deps.selectedVehicle?.customer?.id) {
    deps.notify.toastError(deps.messages.selectVehicle)
    return undefined
  }
  return deps.selectedVehicle
}

async function registeredVehicleForIntake(deps: IntakeCreateDeps): Promise<ExistingVehicle | undefined> {
  if (deps.customerMode === 'existing' && !deps.selectedCustomer?.id) {
    deps.notify.toastError(deps.messages.selectCustomer)
    return undefined
  }
  const { updatePhone, ...choice } = { updatePhone: undefined, ...deps.customerChoice }
  const vehicle = await deps.registerVehicle(
    { ...buildRegisterPayload(deps.newVehicle, deps.newCustomer, deps.customerMode, deps.selectedCustomer?.id), ...choice },
  )
  if (updatePhone && 'customerId' in choice) await saveConfirmedPhone(choice.customerId, updatePhone, deps)
  if (!vehicle.customer?.id) {
    deps.notify.toastError(deps.messages.noCustomerLinked)
    return undefined
  }
  return vehicle
}

/** The advisor confirmed the typed phone for the existing customer; a failure is reported but must not block the order. */
async function saveConfirmedPhone(customerId: string, phone: string, deps: IntakeCreateDeps): Promise<void> {
  try {
    await deps.updateCustomerPhone(customerId, phone)
  } catch {
    deps.notify.toastError(deps.messages.phoneSaveFailed)
  }
}

function intakeOrderPayload(vehicle: ExistingVehicle, deps: IntakeCreateDeps): CreateOrderPayload {
  const pickerl = deps.activeTab === 'existing' && deps.pickerlMode
  return {
    customerId: vehicle.customer?.id ?? '',
    vehicleId: vehicle.id,
    ...deps.orderPayload,
    ...(pickerl && { createPickerlTask: true }),
    ...(pickerl && deps.confirmPickerlOtherSite && { confirmPickerlOtherSite: true }),
  }
}

async function createResolvedIntakeOrder(vehicle: ExistingVehicle, deps: IntakeCreateDeps): Promise<void> {
  const payload = intakeOrderPayload(vehicle, deps)
  const successMessage =
    deps.pickerlMode && deps.activeTab === 'existing' ? deps.messages.pickerlOpened : deps.messages.orderCreated
  try {
    const order = await deps.createOrder(payload)
    const accepted = order.order_number ? deps.acceptedOrderMessage?.(order.order_number) : undefined
    deps.notify.onNavigateCreated(order.id, accepted ?? successMessage, order.order_number)
  } catch (error) {
    reportIntakeCreateFailure(vehicle, error, deps)
  }
}

function reportIntakeCreateFailure(vehicle: ExistingVehicle, error: unknown, deps: IntakeCreateDeps) {
  const otherSite = otherSitePickerlOrderFromError(error, vehicle.id)
  if (otherSite && deps.isCurrentAttempt()) {
    deps.notify.onOtherSitePickerlOrder(otherSite)
    return
  }
  const conflict = conflictFromError(error, {
    vehicleId: vehicle.id,
    tab: deps.activeTab,
    formSignature: deps.formSignature,
    confirmedOpenOrderIds: deps.orderPayload.confirmedOpenOrderIds,
    scheduledOrderId: deps.orderPayload.scheduledOrderId,
  })
  if (conflict && deps.isCurrentAttempt()) {
    deps.notify.onConflict(conflict)
    return
  }
  deps.notify.onCreateFailed(error)
}
