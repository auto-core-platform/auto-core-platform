import type { TyreSet } from '@/api/tyre-storage'
import type { LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { getLoanerBookingCustomerLabel } from '@/api/loaner-vehicles'
import {
  createLoanerBookingActions,
  createLoanerBookingPrintAction,
  createLoanerFleetActions,
  toLoanerBookingActionBooking,
} from '@/features/actions/loaner-actions'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import type { Customer } from '@/api/types'
import type { Vehicle } from '@/api/types'
import type { WorkshopEstimate, WorkshopEstimateVersionDetail } from '@/api/workshop-estimates'
import type { EstimateRowActionContext } from '@/features/actions/estimate-row-actions'
import { createEstimateRowActions } from '@/features/actions/estimate-row-actions'
import type { SalesOrder, WarrantyClaim, WorkshopOrder } from '@/api/types'
import type { CustomerRowActionContext } from '@/features/actions/customer-row-actions'
import { createCustomerRowActions } from '@/features/actions/customer-row-actions'
import type { SalesOrderRowActionContext } from '@/features/actions/sales-order-row-actions'
import { createSalesOrderRowActions } from '@/features/actions/sales-order-row-actions'
import type { VehicleRowActionContext } from '@/features/actions/vehicle-row-actions'
import { createVehicleRowActions } from '@/features/actions/vehicle-row-actions'
import { isWorkshopOrderLockedStatus } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import type { WorkshopOrderRowActionContext } from '@/features/actions/work-order-row-actions'
import { createWorkshopOrderRowActions, createWorkshopOrderTyreMeasurementAction } from '@/features/actions/work-order-row-actions'
import { createWorkshopOrderUndoNotesAction } from '@/features/actions/work-order-undo-notes-action'
import { createWorkOrderDetailActions } from '@/features/actions/work-order-detail-actions'
import { createWorkOrderEstimateActions } from '@/features/actions/work-order-estimate-actions'
import { createWorkOrderMeasurementActions } from '@/features/actions/work-order-measurement-actions'
import { createWarrantyClaimActions } from '@/features/actions/warranty-claim-actions'
import { workshopOrderToListRow } from '@/features/peek/WorkshopOrderPeekContent'
import { createTyreSetTyreMeasurementAction, type TyreSetRowActionContext } from '@/features/actions/tyre-set-row-actions'
import { createCreditNotePrintAction, type CreditNoteRowActionContext } from '@/features/actions/credit-note-row-actions'
import {
  buildCreditNotePaletteContextActions,
  buildCustomerPaletteContextActions,
  buildSalesOrderPaletteContextActions,
  buildEstimatePaletteContextActions,
  buildVehiclePaletteContextActions,
  buildWorkshopOrderPaletteContextActions,
  filterPaletteContextActions,
  mapRegistryActionsToPalette,
  type PaletteContextAction,
  type PaletteContextActionSection,
} from './global-search-context-actions'
import type { GlobalSearchRecordRef } from './global-search-record-route'
import type { PaletteContextTranslations } from './use-palette-context-translations'

type PaletteContextRunContexts = {
  workshop: WorkshopOrderRowActionContext
  customer: CustomerRowActionContext
  vehicle: VehicleRowActionContext
  estimate: EstimateRowActionContext
  tyreSet: TyreSetRowActionContext
  creditNote: CreditNoteRowActionContext
  salesOrder: SalesOrderRowActionContext
}

type PaletteRecords = {
  order?: WorkshopOrder
  workOrderEstimate?: WorkshopEstimate | null
  warrantyClaims?: WarrantyClaim[]
  loanerFleet?: LoanerVehicle[]
  loanerBookings?: LoanerBooking[]
  loanerBooking?: LoanerBooking
  customer?: Customer
  vehicle?: Vehicle
  estimate?: WorkshopEstimateVersionDetail
  tyreSet?: TyreSet
  creditNote?: CreditNoteResponseDto
  salesOrder?: SalesOrder
}

type PaletteSectionInput = {
  ref: GlobalSearchRecordRef
  role: string | undefined
  records: PaletteRecords
  translations: PaletteContextTranslations
  runContexts: PaletteContextRunContexts
}

function technicianOrderRecord(input: PaletteSectionInput) {
  const order = input.records.order
  if (order) return workshopOrderToListRow(order)
  return {
    id: input.ref.id,
    orderNo: input.ref.id,
    customer: '',
    vehicle: '',
    openedAt: '',
    status: 'INVOICED' as const,
  }
}

function technicianOrderItems(input: PaletteSectionInput): PaletteContextAction[] {
  const workshop = input.translations.workshop
  const orderActions = createWorkshopOrderRowActions(workshop)
  return mapRegistryActionsToPalette(
    [
      createWorkshopOrderTyreMeasurementAction(workshop),
      ...orderActions.filter((action) => action.id === ENTITY_ACTION_IDS.workOrderReschedule),
    ],
    input.role,
    technicianOrderRecord(input),
    input.runContexts.workshop,
    () => '',
  )
}

function workshopOrderItems(input: PaletteSectionInput): PaletteContextAction[] {
  const order = input.records.order
  if (!order) return []
  const workshop = input.translations.workshop
  const rowActions = buildWorkshopOrderPaletteContextActions(
    createWorkshopOrderRowActions(workshop),
    input.role,
    order,
    input.runContexts.workshop,
    input.translations.nav,
  )
  const describeOrder = () =>
    input.translations.nav('globalSearch.contextActions.workOrder', {
      orderNo: order.order_number ?? order.id,
    })
  const undoItems = mapRegistryActionsToPalette(
    [createWorkshopOrderUndoNotesAction(workshop)],
    input.role,
    order,
    input.runContexts.workshop,
    () => order.order_number ?? order.id,
  )
  // Checkout, invoice, task and warranty actions of the order page: from Cmd+K they open the page with `?action=<id>`.
  const detailItems = mapRegistryActionsToPalette(
    createWorkOrderDetailActions(workshop),
    input.role,
    order,
    input.runContexts.workshop,
    describeOrder,
  )
  const measurementItems = mapRegistryActionsToPalette(
    createWorkOrderMeasurementActions(workshop),
    input.role,
    { id: order.id },
    input.runContexts.workshop,
    describeOrder,
  )
  const estimateItemsForOrder = mapRegistryActionsToPalette(
    createWorkOrderEstimateActions(workshop),
    input.role,
    {
      orderId: order.id,
      orderStatus: order.status,
      isLocked: isWorkshopOrderLockedStatus(order.status),
      estimate: input.records.workOrderEstimate ?? null,
      waitingCustomerTaskCount: (order.tasks ?? []).filter(
        (task) => task.status === 'WAITING_CUSTOMER',
      ).length,
    },
    input.runContexts.workshop,
    describeOrder,
  )
  const warrantyItems = mapRegistryActionsToPalette(
    createWarrantyClaimActions(workshop),
    input.role,
    { id: order.id, claims: input.records.warrantyClaims ?? [] },
    input.runContexts.workshop,
    describeOrder,
  )
  const loaner = order.loanerBooking
  const loanerItems = loaner
    ? mapRegistryActionsToPalette(
        createLoanerBookingActions(workshop),
        input.role,
        {
          id: loaner.loanerVehicleId,
          bookings: [toLoanerBookingActionBooking(loaner, workshopOrderToListRow(order).customer)],
        },
        input.runContexts.workshop,
        describeOrder,
      )
    : []
  return [
    ...rowActions,
    ...undoItems,
    ...detailItems,
    ...measurementItems,
    ...estimateItemsForOrder,
    ...warrantyItems,
    ...loanerItems,
  ]
}

/** The loaner fleet page: new vehicle, and for the focused fleet row a new booking and its booking actions. */
function loanerVehicleItems(input: PaletteSectionInput): PaletteContextAction[] {
  const workshop = input.translations.workshop
  const vehicle = input.records.loanerFleet?.find((candidate) => candidate.id === input.ref.id)
  const describe = () => vehicle?.displayName ?? workshop('loaner.title')
  const fleetItems = mapRegistryActionsToPalette(
    createLoanerFleetActions(workshop),
    input.role,
    { vehicle: vehicle ? { id: vehicle.id } : null },
    input.runContexts.workshop,
    describe,
  )
  if (!vehicle) return fleetItems
  const bookings = (input.records.loanerBookings ?? [])
    .filter((booking) => booking.loanerVehicleId === vehicle.id)
    .map((booking) => toLoanerBookingActionBooking(booking, getLoanerBookingCustomerLabel(booking)))
  const bookingItems = mapRegistryActionsToPalette(
    createLoanerBookingActions(workshop),
    input.role,
    { id: vehicle.id, bookings },
    input.runContexts.workshop,
    describe,
  )
  return [...fleetItems, ...bookingItems]
}

/** The loaner booking protocol page: prints the protocol with the same role gate as the page button. */
function loanerBookingItems(input: PaletteSectionInput): PaletteContextAction[] {
  const booking = input.records.loanerBooking
  if (!booking) return []
  return mapRegistryActionsToPalette(
    [createLoanerBookingPrintAction(input.translations.workshop)],
    input.role,
    booking,
    {},
    () => booking.loanerVehicle?.displayName ?? getLoanerBookingCustomerLabel(booking),
  )
}

function customerItems(input: PaletteSectionInput): PaletteContextAction[] {
  const customer = input.records.customer
  if (!customer) return []
  return buildCustomerPaletteContextActions(
    createCustomerRowActions(input.translations.customers),
    input.role,
    customer,
    input.runContexts.customer,
    input.translations.nav,
  )
}

function vehicleItems(input: PaletteSectionInput): PaletteContextAction[] {
  const vehicle = input.records.vehicle
  if (!vehicle) return []
  return buildVehiclePaletteContextActions(
    createVehicleRowActions(input.translations.vehicles),
    input.role,
    vehicle,
    input.runContexts.vehicle,
    input.translations.nav,
  )
}

function estimateItems(input: PaletteSectionInput): PaletteContextAction[] {
  const estimate = input.records.estimate
  if (!estimate) return []
  return buildEstimatePaletteContextActions(
    createEstimateRowActions(input.translations.workshop),
    input.role,
    estimate,
    input.runContexts.estimate,
    input.translations.nav,
  )
}

function tyreSetItems(input: PaletteSectionInput): PaletteContextAction[] {
  const tyreSet = input.records.tyreSet
  if (!tyreSet) return []
  return mapRegistryActionsToPalette(
    [createTyreSetTyreMeasurementAction(input.translations.workshop)],
    input.role,
    tyreSet,
    input.runContexts.tyreSet,
    () => tyreSet.label,
  )
}

function creditNoteItems(input: PaletteSectionInput): PaletteContextAction[] {
  const creditNote = input.records.creditNote
  if (!creditNote) return []
  return buildCreditNotePaletteContextActions(
    [createCreditNotePrintAction(input.translations.finance)],
    input.role,
    creditNote,
    input.runContexts.creditNote,
    input.translations.nav,
  )
}

function salesOrderItems(input: PaletteSectionInput): PaletteContextAction[] {
  const salesOrder = input.records.salesOrder
  if (!salesOrder) return []
  return buildSalesOrderPaletteContextActions(
    createSalesOrderRowActions(input.translations.sales),
    input.role,
    salesOrder,
    input.runContexts.salesOrder,
    input.translations.nav,
  )
}

const PALETTE_ITEMS: Record<
  GlobalSearchRecordRef['entity'],
  (input: PaletteSectionInput) => PaletteContextAction[]
> = {
  workshop_order: workshopOrderItems,
  customer: customerItems,
  vehicle: vehicleItems,
  estimate: estimateItems,
  tyre_set: tyreSetItems,
  loaner_vehicle: loanerVehicleItems,
  loaner_booking: loanerBookingItems,
  credit_note: creditNoteItems,
  sales_order: salesOrderItems,
}

function paletteItems(input: PaletteSectionInput): PaletteContextAction[] {
  if (input.ref.entity === 'workshop_order' && input.role === 'TECH') {
    return technicianOrderItems(input)
  }
  return PALETTE_ITEMS[input.ref.entity](input)
}

export function buildPaletteContextSection(
  ref: GlobalSearchRecordRef,
  role: string | undefined,
  query: string,
  records: PaletteRecords,
  translations: PaletteContextTranslations,
  runContexts: PaletteContextRunContexts,
): PaletteContextActionSection | null {
  const filtered = filterPaletteContextActions(
    paletteItems({ ref, role, records, translations, runContexts }),
    query,
  )
  if (filtered.length === 0) return null
  return { heading: translations.nav('globalSearch.contextActions.heading'), items: filtered }
}
