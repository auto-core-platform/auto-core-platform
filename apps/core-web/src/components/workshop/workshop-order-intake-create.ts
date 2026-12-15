import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import type { WorkshopOrder } from '@/api/types'
import { customerMatchFromError, type CustomerMatchCandidate, type CustomerMatchChoice } from './QuickRegisterCustomerMatch'
import type { DataTablePendingRowMeta } from '@/components/data-table/data-table-states'
import type { WorkshopOrderListRow } from '@/features/actions/work-order-row-actions'
import {
  buildRegisterPayload,
  conflictFromError,
  type ExistingOrderConflict,
  otherSitePickerlOrderFromError,
  type NewCustomerForm,
  type OtherSitePickerlOrder,
  type NewVehicleForm,
} from '@/features/workshop/intake-form'
import { getWorkshopCustomerDisplayName } from '@/features/workshop/pick-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { parseExistingVehicle } from './parse-existing-vehicle'

type ExistingVehicle = {
  id: string
  year: number | string
  make: string
  model: string
  customer: WorkshopOrder['customer']
}

/** Why a list-pending create failed. `conflict` keeps the live order of a VEHICLE_HAS_ACTIVE_ORDER 409 reachable. */
export type PendingOrderFailure = {
  message: string
  conflict?: { orderId: string; orderNumber?: string }
}

export type WorkshopOrderListPendingRow = WorkshopOrderListRow & DataTablePendingRowMeta & {
  /** The submitted payload, so Retry re-sends exactly this create on the same row. */
  createPayload: CreateOrderPayload
  pendingFailure?: PendingOrderFailure
}

export type CreateOrderPayload = {
  customerId: string
  vehicleId: string
  odometer?: number
  fuelLevel?: number
  reportedIssue?: string
  notes?: string
  createPickerlTask?: boolean
  confirmPickerlOtherSite?: boolean
  /** The advisor's decision on the vehicle's appointment (AUT-1955). */
  scheduledOrderId?: string
  createSeparate?: boolean
  /** Structured intake commitments (AUT-1962). */
  pickupPromisedAt?: string
  callbackPhone?: string
  approvalLimitCents?: number
}

type CreateOrderFn = (payload: CreateOrderPayload) => Promise<{ id: string; order_number?: string }>

export function buildWorkshopOrderPendingListRow(
  localId: string,
  vehicle: ExistingVehicle,
  createPayload: CreateOrderPayload,
): WorkshopOrderListPendingRow {
  return {
    id: localId,
    __dataTablePending: true,
    createPayload,
    orderNo: '',
    customer: getWorkshopCustomerDisplayName({ customer: vehicle.customer } as WorkshopOrder),
    vehicle: `${formatVehicleLabel(vehicle)}`,
    openedAt: '',
    status: 'SCHEDULED',
  }
}

type PendingCallbacks = {
  listPendingMode: boolean
  onPendingOrder?: (row: WorkshopOrderListPendingRow, meta: { localId: string }) => void
  onPendingOrderSettled?: (localId: string, serverOrderId: string) => void
  closeDialog: () => void
}

export function startPendingWorkshopOrder(
  vehicle: ExistingVehicle,
  payload: CreateOrderPayload,
  callbacks: PendingCallbacks,
): string | undefined {
  if (!callbacks.listPendingMode || !callbacks.onPendingOrder) return undefined
  const localId = generateId()
  callbacks.onPendingOrder(buildWorkshopOrderPendingListRow(localId, vehicle, payload), { localId })
  callbacks.closeDialog()
  return localId
}

/**
 * Runs (or re-runs) the create behind a pending row. The row stays until the orders refetch that
 * `useCreateWorkshopOrder` triggers, so a failure only marks it and a retry reuses the same row id.
 */
export async function createPendingWorkshopOrder(
  localId: string,
  payload: CreateOrderPayload,
  createOrder: CreateOrderFn,
  outcome: {
    createFailedMessage: string
    onSettled: (localId: string, serverOrderId: string) => void
    onFailed: (localId: string, failure: PendingOrderFailure) => void
  },
): Promise<void> {
  let order: { id: string }
  try {
    order = await createOrder(payload)
  } catch (error) {
    outcome.onFailed(localId, pendingOrderFailureFromError(error, payload.vehicleId, outcome.createFailedMessage))
    return
  }
  // Outside the try: a throwing success handler must not turn a created order into a retryable failure.
  outcome.onSettled(localId, order.id)
}

function pendingOrderFailureFromError(error: unknown, vehicleId: string, fallback: string): PendingOrderFailure {
  const conflict = conflictFromError(error, { vehicleId, tab: 'existing', formSignature: '' })
  if (conflict) {
    return { message: conflict.message, conflict: { orderId: conflict.orderId, orderNumber: conflict.orderNumber } }
  }
  return { message: getErrorMessage(error, fallback) }
}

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
  pendingCallbacks: PendingCallbacks
  notify: {
    toastSuccess: (message: string) => void
    onNavigateCreated: (orderId: string, message: string, orderNumber?: string) => void
    toastError: (message: string) => void
    /** The VIN already belongs to this vehicle: the dialog can continue with it instead of registering. */
    onVehicleExists: (vehicleId: string) => void
    onConflict: (conflict: ExistingOrderConflict) => void
    onOtherSitePickerlOrder: (order: OtherSitePickerlOrder) => void
    onCustomerMatch: (candidate: CustomerMatchCandidate) => void
    onPendingFailed: (localId: string, failure: PendingOrderFailure) => void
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
  if (deps.activeTab === 'existing') return existingVehicleForIntake(deps)
  return registeredVehicleForIntake(deps)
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
  const pendingLocalId = startPendingWorkshopOrder(vehicle, payload, deps.pendingCallbacks)
  if (pendingLocalId) {
    // List create stays on the list; the pending row remains until the orders refetch includes the order.
    await createPendingWorkshopOrder(pendingLocalId, payload, deps.createOrder, {
      createFailedMessage: deps.messages.createFailed,
      onSettled: (localId, serverOrderId) => {
        deps.pendingCallbacks.onPendingOrderSettled?.(localId, serverOrderId)
        deps.notify.toastSuccess(successMessage)
      },
      onFailed: deps.notify.onPendingFailed,
    })
    return
  }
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
  })
  if (conflict && deps.isCurrentAttempt()) {
    deps.notify.onConflict(conflict)
    return
  }
  deps.notify.toastError(getErrorMessage(error, deps.messages.createFailed))
}
