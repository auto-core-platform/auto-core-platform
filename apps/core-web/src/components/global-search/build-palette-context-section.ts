import type { LoanerProtocol } from '@/api/loaner-protocol'
import {
  createWorkOrderLoanerBookAction,
  createWorkOrderLoanerMatchPickupAction,
  toWorkOrderLoanerRecord,
} from '@/features/actions/work-order-loaner-actions'
import { requestLoanerReturn } from '@/features/actions/loaner-return-request'
import { can, type Access } from '@/access/access'
import type { TyreSet } from '@/api/tyre-storage'
import type { BookingRequestHistoryItem, BookingRequestItem } from '@/api/online-booking'
import type { LoanerBooking, LoanerDamage, LoanerVehicle } from '@/api/loaner-vehicles'
import { getLoanerBookingCustomerLabel } from '@/api/loaner-vehicles'
import { createBookingRequestActions } from '@/features/actions/booking-request-actions'
import {
  createLoanerBookingActions,
  loanerBookingActionId,
  createLoanerBookingPrintAction,
  createLoanerProtocolPdfActions,
  createLoanerFleetActions,
  LOANER_VEHICLE_SEARCH_PARAM,
  toLoanerBookingActionBooking,
} from '@/features/actions/loaner-actions'
import { createLoanerDamageActions, type LoanerDamageActionRecord } from '@/features/actions/loaner-damage-actions'
import { createLoanerFeeActions } from '@/features/actions/loaner-fee-actions'
import type { OpenLoanerFee } from '@/api/loaner-fees'
import { createLoanerHistoryActions, isWhoHadAnswerShown } from '@/features/actions/loaner-history-actions'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import type { Customer } from '@/api/types'
import type { Vehicle } from '@/api/types'
import type { CustomerNote } from '@/api/customers'
import type { CustomerErasureStatus } from '@/api/customer-gdpr'
import { createCustomerNoteActions, type useCustomerNoteActionMutations } from '@/features/actions/customer-note-actions'
import type { EntityActionChild, EntityActionDefinition } from '@/features/actions/entity-action'
import type { VehiclePartyResponse } from '@/api/vehicles'
import type { VehicleNotice } from '@/api/vehicle-notices'
import { createVehicleNoticePaletteActions } from '@/features/actions/vehicle-notice-actions'
import { customerServiceVehicleChoices, createCustomerPageActions, createVehiclePageActions, createVehiclePartyEndAction, createVehicleInspectionActions } from '@/features/actions/customer-vehicle-page-actions'
import { canManageCustomerNotes, canManageVehicleParties, isTyreStorableOrder, isWorkshopOrderLockedStatus } from '@/features/actions/action-role-predicates'
import { formatPartyCustomerName, formatVehiclePartyRole } from '@/pages/vehicles/vehicle-party-model'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { WorkshopEstimate, WorkshopEstimateVersionDetail } from '@/api/workshop-estimates'
import type { EstimateRowActionContext } from '@/features/actions/estimate-row-actions'
import { createEstimateRowActions } from '@/features/actions/estimate-row-actions'
import type { NavigateFunction } from 'react-router-dom'
import type { Invoice, InvoiceListEntry, SalesOrder, Vendor, WarrantyApproval,
  WarrantyClaim, WorkshopOrder } from '@/api/types'
import type { CustomerRowActionContext } from '@/features/actions/customer-row-actions'
import { createCustomerRowActions } from '@/features/actions/customer-row-actions'
import { createCustomerGdprActions } from '@/features/actions/customer-gdpr-actions'
import type { SalesOrderRowActionContext } from '@/features/actions/sales-order-row-actions'
import { createSalesOrderPrintActions } from '@/features/actions/sales-order-print-actions'
import { createSalesOrderRowActions } from '@/features/actions/sales-order-row-actions'
import {
  createPurchaseOrderDetailActions,
  createVendorDetailActions,
  createVendorListActions,
  type PurchaseOrderActionContext,
  type PurchaseOrderDetailActionRecord,
  type VendorDetailActionContext,
  type VendorStatusActionContext,
} from '@/features/actions/purchasing-vendor-actions'
import { createVendorArticleAssignAction, vendorArticlePaletteActions } from '@/features/actions/vendor-article-actions'
import {
  createVendorOrderSetupActions,
  orderFilePaletteActions,
  orderSetupPaletteActions,
} from '@/features/actions/order-file-actions'
import type { VehicleRowActionContext } from '@/features/actions/vehicle-row-actions'
import { createVehicleRowActions } from '@/features/actions/vehicle-row-actions'
import { createInvoiceDownloadAction, invoiceOpenWorkshopOrderAction } from '@/features/actions/invoice-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import type { WorkshopOrderRowActionContext } from '@/features/actions/work-order-row-actions'
import { createWorkshopOrderRowActions, createWorkshopOrderTyreMeasurementAction } from '@/features/actions/work-order-row-actions'
import { createWorkshopOrderUndoNotesAction } from '@/features/actions/work-order-undo-notes-action'
import { createWorkOrderDetailActions, type WorkOrderNoticeTarget } from '@/features/actions/work-order-detail-actions'
import { createWorkOrderEstimateActions } from '@/features/actions/work-order-estimate-actions'
import type { SignatureOptions, SignatureRequest } from '@/api/estimate-signature'
import { workOrderDetailPath } from '@/features/actions/work-order-detail-actions'
import { buildEstimateSignatureRecord, createEstimateSignatureActions } from '@/features/actions/estimate-signature-actions'
import { createWorkOrderCarAwayActions } from '@/features/actions/work-order-car-away-actions'
import { createWorkOrderContactActions } from '@/features/actions/work-order-contact-actions'
import { createWorkOrderCreditLimitActions } from '@/features/actions/work-order-credit-limit-actions'
import { createWorkOrderHandoverActions } from '@/features/actions/work-order-handover-actions'
import { createWorkOrderReadyEmailActions } from '@/features/actions/work-order-ready-email-actions'
import { pendingNoticeCode } from '@/components/workshop/ready-email-actions'
import { createWorkOrderRescheduleNoticeActions } from '@/features/actions/work-order-reschedule-notice-actions'
import { createWorkOrderMeasurementActions } from '@/features/actions/work-order-measurement-actions'
import { createWarrantyApprovalActions } from '@/features/actions/warranty-approval-actions'
import { createWarrantyClaimActions } from '@/features/actions/warranty-claim-actions'
import { workshopOrderToListRow } from '@/features/peek/WorkshopOrderPeekContent'
import { createTyreOutboundAssignAction, createTyreOutboundRemoveAction, createTyreSetTyreMeasurementAction, createTyreStoreAction, createTyreSwapAction, type TyreSetRowActionContext } from '@/features/actions/tyre-set-row-actions'
import { createCreditNotePrintAction, type CreditNoteRowActionContext } from '@/features/actions/credit-note-row-actions'
import {
  createVehicleCostActions,
  createVehicleStockDetailActions,
  type VehicleStockDetailActionContext,
  type VehicleStockDetailRecord,
} from '@/features/actions/vehicle-stock-actions'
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
import { createToteSlipPrintAction } from '@/features/workshop/tote-slip'
import { createPlannerDayListPrintAction } from '@/features/workshop/planner/planner-day-list-actions'
import { isStepBlocked } from '@/features/actions/blocked-steps'
import type { GlobalSearchRecordRef } from './global-search-record-route'
import type { PaletteContextTranslations } from './use-palette-context-translations'

type PaletteContextRunContexts = {
  workshop: WorkshopOrderRowActionContext
  customer: CustomerRowActionContext & { notes?: ReturnType<typeof useCustomerNoteActionMutations> }
  vehicle: VehicleRowActionContext & { pathname?: string; onEndParty?: (partyId: string) => Promise<void> }
  estimate: EstimateRowActionContext
  tyreSet: TyreSetRowActionContext
  creditNote: CreditNoteRowActionContext
  salesOrder: SalesOrderRowActionContext
  purchaseOrder?: PurchaseOrderActionContext
  vendor?: VendorDetailActionContext & VendorStatusActionContext
  invoice?: { onDownloadPdf: (invoice: InvoiceListEntry) => Promise<unknown>; navigate: NavigateFunction }
  vehicleStock?: VehicleStockDetailActionContext & { openCostDialog: () => void }
}

type PaletteRecords = {
  order?: WorkshopOrder
  workOrderEstimate?: WorkshopEstimate | null
  workOrderDraftHasNoLines?: boolean
  workOrderSignature?: { request: SignatureRequest | null; options: SignatureOptions | null }
  warrantyClaims?: WarrantyClaim[]
  warrantyApprovals?: WarrantyApproval[]
  orderDamageRepair?: LoanerDamageActionRecord | null
  loanerFleet?: LoanerVehicle[]
  /** Known damages of the focused loaner fleet row. */
  loanerDamages?: LoanerDamage[]
  loanerBookings?: LoanerBooking[]
  loanerFees?: OpenLoanerFee[]
  bookingRequests?: BookingRequestItem[]
  decidedBookingRequests?: BookingRequestHistoryItem[]
  loanerBooking?: LoanerBooking
  loanerProtocol?: LoanerProtocol
  customer?: Customer & { vehicles?: Vehicle[] }
  customerNotes?: CustomerNote[]
  customerErasure?: CustomerErasureStatus
  vehicle?: Vehicle
  vehicleParties?: VehiclePartyResponse[]
  vehicleIdentityAvailable?: boolean
  vehicleNotices?: VehicleNotice[]
  noticeTargets?: WorkOrderNoticeTarget[]
  inspection?: { connectionId?: string; openOrder?: { id: string } | null }
  estimate?: WorkshopEstimateVersionDetail
  tyreSet?: TyreSet
  creditNote?: CreditNoteResponseDto
  salesOrder?: SalesOrder
  purchaseOrder?: PurchaseOrderDetailActionRecord
  vendor?: Vendor
  invoice?: Invoice
  vehicleStock?: VehicleStockDetailRecord
}

type PaletteSectionInput = {
  ref: GlobalSearchRecordRef
  access: Access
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
    input.access,
    technicianOrderRecord(input),
    input.runContexts.workshop,
    () => '',
  )
}

function openLoanerActionOnOrder(input: PaletteSectionInput, parentId: string, bookingId: string) {
  input.runContexts.workshop.navigate(
    buildActionDialogHref(
      APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', input.ref.id),
      loanerBookingActionId(parentId, bookingId),
    ),
  )
}

/** The autosign actions of the order's KVA card for Strg+K (AUT-2735). */
function signaturePaletteItems(
  input: PaletteSectionInput,
  order: WorkshopOrder,
  describe: () => string,
): PaletteContextAction[] {
  const signature = input.records.workOrderSignature
  const record = buildEstimateSignatureRecord({
    orderId: order.id,
    orderStatus: order.status,
    isLocked: isWorkshopOrderLockedStatus(order.status),
    estimate: input.records.workOrderEstimate ?? null,
    request: signature?.request ?? null,
    options: signature?.options ?? null,
  })
  return mapRegistryActionsToPalette(
    createEstimateSignatureActions(input.translations.workshop, workOrderDetailPath),
    input.access,
    record,
    { navigate: input.runContexts.workshop.navigate },
    describe,
  )
}

/** The claims and the approval requests of the order; both open on the order page. */
function warrantyPaletteItems(
  input: PaletteSectionInput,
  order: NonNullable<PaletteSectionInput['records']['order']>,
  describeOrder: () => string,
): PaletteContextAction[] {
  const workshop = input.translations.workshop
  const claimItems = mapRegistryActionsToPalette(
    createWarrantyClaimActions(workshop),
    input.access,
    { id: order.id, claims: input.records.warrantyClaims ?? [] },
    input.runContexts.workshop,
    describeOrder,
  )
  const approvalItems = mapRegistryActionsToPalette(
    createWarrantyApprovalActions(workshop),
    input.access,
    {
      id: order.id,
      settled: order.status === 'INVOICED' || order.status === 'CANCELLED',
      approvals: input.records.warrantyApprovals ?? [],
    },
    input.runContexts.workshop,
    describeOrder,
  )
  return [...claimItems, ...approvalItems]
}

/** "Damage repaired?" of a finished damage order (AUT-3996). */
function damageRepairItems(input: PaletteSectionInput): PaletteContextAction[] {
  const repair = input.records.orderDamageRepair
  if (!repair) return []
  return mapRegistryActionsToPalette(
    createLoanerDamageActions(input.translations.workshop).filter(
      (action) => action.id === ENTITY_ACTION_IDS.loanerDamageRelease,
    ),
    input.access,
    repair,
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
    input.access,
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
    input.access,
    order,
    input.runContexts.workshop,
    () => order.order_number ?? order.id,
  )
  // Checkout, invoice, task and warranty actions of the order page: from Cmd+K they open the page with `?action=<id>`.
  const detailItems = mapRegistryActionsToPalette(
    createWorkOrderDetailActions(workshop),
    input.access,
    { ...order, noticeTargets: input.records.noticeTargets },
    input.runContexts.workshop,
    describeOrder,
  )
  const measurementItems = mapRegistryActionsToPalette(
    createWorkOrderMeasurementActions(workshop),
    input.access,
    { id: order.id },
    input.runContexts.workshop,
    describeOrder,
  )
  const estimateItemsForOrder = mapRegistryActionsToPalette(
    createWorkOrderEstimateActions(workshop),
    input.access,
    {
      orderId: order.id,
      orderStatus: order.status,
      isLocked: isWorkshopOrderLockedStatus(order.status),
      estimate: input.records.workOrderEstimate ?? null,
      draftHasNoLines: input.records.workOrderDraftHasNoLines,
      vehicleId: order.vehicle_id,
      waitingCustomerTaskCount: (order.tasks ?? []).filter(
        (task) => task.status === 'WAITING_CUSTOMER',
      ).length,
    },
    input.runContexts.workshop,
    describeOrder,
  )
  const signatureItems = signaturePaletteItems(input, order, describeOrder)
  const readyEmailItems = mapRegistryActionsToPalette(
    createWorkOrderReadyEmailActions(workshop),
    input.access,
    { orderId: order.id, noticeCode: pendingNoticeCode(order.ready_email_notice) },
    input.runContexts.workshop,
    describeOrder,
  )
  const handoverItems = mapRegistryActionsToPalette(
    createWorkOrderHandoverActions(workshop),
    input.access,
    { orderId: order.id, orderStatus: order.status, handedOverAt: order.vehicle_handed_over_at },
    input.runContexts.workshop,
    describeOrder,
  )
  const contactItems = mapRegistryActionsToPalette(
    createWorkOrderContactActions(workshop),
    input.access,
    { orderId: order.id, orderStatus: order.status, handedOverAt: order.vehicle_handed_over_at },
    input.runContexts.workshop,
    describeOrder,
  )
  const carAwayItems = mapRegistryActionsToPalette(
    createWorkOrderCarAwayActions(workshop),
    input.access,
    { orderId: order.id, orderStatus: order.status, carWithCustomerSince: order.car_with_customer_since },
    input.runContexts.workshop,
    describeOrder,
  )
  const rescheduleNoticeItems = mapRegistryActionsToPalette(
    createWorkOrderRescheduleNoticeActions(workshop),
    input.access,
    { orderId: order.id, customerNotInformed: order.status === 'SCHEDULED' && order.reschedule_notice_from_start_at != null },
    input.runContexts.workshop,
    describeOrder,
  )
  const creditLimitItems = mapRegistryActionsToPalette(
    createWorkOrderCreditLimitActions(workshop),
    input.access,
    { orderId: order.id, inShop: order.status === 'INTAKE' || order.status === 'IN_PROGRESS' },
    input.runContexts.workshop,
    describeOrder,
  )
  const warrantyItems = warrantyPaletteItems(input, order, describeOrder)
  // The order page decides on open: a stored set of the vehicle is not part of the palette record.
  const swapItems = mapRegistryActionsToPalette(
    [createTyreSwapAction(input.translations.inventory)],
    input.access,
    { orderId: order.id, hasStoredSet: !isWorkshopOrderLockedStatus(order.status) },
    input.runContexts.workshop,
    describeOrder,
  )
  const storeItems = mapRegistryActionsToPalette(
    [createTyreStoreAction(input.translations.inventory)],
    input.access,
    { orderId: order.id, storable: isTyreStorableOrder(order, order.customer) },
    input.runContexts.workshop,
    describeOrder,
  )
  const outboundRecord = {
    orderId: order.id,
    bookable: (order.status === 'SCHEDULED' || order.status === 'INTAKE') && Boolean(order.scheduled_start_at),
  }
  const outboundItems = mapRegistryActionsToPalette(
    [
      createTyreOutboundAssignAction(input.translations.inventory('tyreStorage.outbound.title')),
      createTyreOutboundRemoveAction(input.translations.inventory('tyreStorage.outbound.remove')),
    ],
    input.access,
    outboundRecord,
    input.runContexts.workshop,
    describeOrder,
  )
  const loaner = order.loanerBooking
  const bookLoanerItems = mapRegistryActionsToPalette(
    [createWorkOrderLoanerBookAction(workshop), createWorkOrderLoanerMatchPickupAction(workshop)],
    input.access,
    toWorkOrderLoanerRecord(order),
    input.runContexts.workshop,
    describeOrder,
  )
  const loanerItems = loaner
    ? mapRegistryActionsToPalette(
        createLoanerBookingActions(workshop),
        input.access,
        {
          id: loaner.loanerVehicleId,
          bookings: [toLoanerBookingActionBooking(loaner, workshopOrderToListRow(order).customer)],
        },
        // Return, hand-over and extension open on the order itself (`?action=<id>` of the order page).
        {
          ...input.runContexts.workshop,
          page: {
            return: requestLoanerReturn,
            handOver: (bookingId: string) => openLoanerActionOnOrder(input, ENTITY_ACTION_IDS.loanerBookingHandOver, bookingId),
            extend: (bookingId: string) => openLoanerActionOnOrder(input, ENTITY_ACTION_IDS.loanerBookingExtend, bookingId),
          },
        },
        describeOrder,
      )
    : []
  return [
    ...rowActions,
    ...undoItems,
    ...detailItems,
    ...measurementItems,
    ...estimateItemsForOrder,
    ...signatureItems,
    ...readyEmailItems,
    ...handoverItems,
    ...contactItems,
    ...carAwayItems,
    ...rescheduleNoticeItems,
    ...creditLimitItems,
    ...warrantyItems,
    ...swapItems,
    ...storeItems,
    ...outboundItems,
    ...bookLoanerItems,
    ...loanerItems,
    ...damageRepairItems(input),
  ]
}

/** The loaner fleet page: new vehicle, and for the focused fleet row a new booking and its booking actions. */
function loanerVehicleItems(input: PaletteSectionInput): PaletteContextAction[] {
  const workshop = input.translations.workshop
  const vehicle = input.records.loanerFleet?.find((candidate) => candidate.id === input.ref.id)
  const describe = () => vehicle?.displayName ?? workshop('loaner.title')
  const fleetItems = mapRegistryActionsToPalette(
    createLoanerFleetActions(workshop),
    input.access,
    { vehicle: vehicle ? { id: vehicle.id, displayName: vehicle.displayName, status: vehicle.status, active: vehicle.active } : null },
    input.runContexts.workshop,
    describe,
  )
  if (!vehicle) return [...fleetItems, ...loanerFeeItems(input, describe)]
  const bookings = (input.records.loanerBookings ?? [])
    .filter((booking) => booking.loanerVehicleId === vehicle.id)
    .map((booking) => ({
      ...toLoanerBookingActionBooking(booking, getLoanerBookingCustomerLabel(booking)),
      vehicleStatus: vehicle.status,
    }))
  const bookingItems = mapRegistryActionsToPalette(
    createLoanerBookingActions(workshop),
    input.access,
    { id: vehicle.id, bookings },
    input.runContexts.workshop,
    describe,
  )
  const damageItems = loanerDamageItems(input, vehicle.id, describe)
  return [...fleetItems, ...bookingItems, ...damageItems, ...loanerFeeItems(input, describe)]
}

/** "Repariert" per known damage of the focused car (AUT-3996). */
function loanerDamageItems(input: PaletteSectionInput, vehicleId: string, describe: () => string): PaletteContextAction[] {
  return mapRegistryActionsToPalette(
    createLoanerDamageActions(input.translations.workshop).filter(
      (action) => action.id === ENTITY_ACTION_IDS.loanerDamageRepaired,
    ),
    input.access,
    { id: vehicleId, loanerVehicleId: vehicleId, damages: input.records.loanerDamages ?? [] },
    input.runContexts.workshop,
    describe,
  )
}

/** Open loaner cost of the fleet page: invoice draft and waiver, one entry per open loan. */
function loanerFeeItems(input: PaletteSectionInput, describe: () => string): PaletteContextAction[] {
  return mapRegistryActionsToPalette(
    createLoanerFeeActions(input.translations.workshop),
    input.access,
    { id: 'loaner-fees', fees: input.records.loanerFees ?? [] },
    { navigate: input.runContexts.workshop.navigate },
    describe,
  )
}

/** The booking request list: accept and reject offer one entry per open request (the page opens its dialog). */
function bookingRequestItems(input: PaletteSectionInput): PaletteContextAction[] {
  const requests = (input.records.bookingRequests ?? []).map((request) => ({
    id: request.id,
    label: `${request.customerName} · ${request.plate}`,
    separateAllowed: request.openOrder?.separateAllowed,
  }))
  const workshop = input.translations.workshop
  return mapRegistryActionsToPalette(
    createBookingRequestActions(workshop),
    input.access,
    {
      id: 'booking-requests',
      requests,
      decided: (input.records.decidedBookingRequests ?? [])
        .filter((request) => !request.anonymized)
        .map((request) => ({
          id: request.id,
          label: `${request.customerName} · ${request.plate}`,
          hold: request.retentionHold,
        })),
    },
    input.runContexts.workshop,
    () => workshop('bookingRequests.title'),
  )
}

/** The loaner booking protocol page: prints the protocol with the same role gate as the page button. */
function loanerBookingItems(input: PaletteSectionInput): PaletteContextAction[] {
  const booking = input.records.loanerBooking
  if (!booking) return []
  const label = () => booking.loanerVehicle?.displayName ?? getLoanerBookingCustomerLabel(booking)
  const signedPhases = input.records.loanerProtocol?.signatures.map((signature) => signature.phase) ?? []
  return [
    ...mapRegistryActionsToPalette([createLoanerBookingPrintAction(input.translations.workshop)], input.access, booking, {}, label),
    ...mapRegistryActionsToPalette(
      createLoanerProtocolPdfActions(input.translations.workshop),
      input.access,
      { id: booking.id, signedPhases },
      {},
      label,
    ),
  ]
}

/** The "who had the car" page: print the answer on screen and export the chosen vehicle's loans. */
function loanerHistoryItems(input: PaletteSectionInput): PaletteContextAction[] {
  const workshop = input.translations.workshop
  const vehicleId = new URLSearchParams(window.location.search).get(LOANER_VEHICLE_SEARCH_PARAM)
  return mapRegistryActionsToPalette(
    createLoanerHistoryActions(workshop),
    input.access,
    { vehicleId, hasAnswer: isWhoHadAnswerShown() },
    {},
    () => workshop('loaner.whoHad.title'),
  )
}

/** The tote slip page: prints the slip like its page button. */
function toteSlipItems(input: PaletteSectionInput): PaletteContextAction[] {
  const label = input.translations.workshop('toteSlip.print')
  return mapRegistryActionsToPalette(
    [createToteSlipPrintAction(label)],
    input.access,
    { orderId: input.ref.id },
    {},
    () => input.translations.workshop('toteSlip.title'),
  )
}

/** The planner day list: prints the list like its page button. */
function plannerDayListItems(input: PaletteSectionInput): PaletteContextAction[] {
  const label = input.translations.workshop('planner.dayList.print')
  return mapRegistryActionsToPalette(
    [createPlannerDayListPrintAction(label)],
    input.access,
    {},
    {},
    () => input.translations.workshop('planner.dayList.title'),
  )
}

function customerItems(input: PaletteSectionInput): PaletteContextAction[] {
  const customer = input.records.customer
  if (!customer) return []
  const customerActions = createCustomerPageActions(input.translations.customers)
  const { salesOrder, freeInvoice, startService, addVehicle, privacy, grant, revoke, merge } = customerActions
  const context = input.runContexts.customer
  const actions = createCustomerNoteActions(input.translations.customers, customer.id)
  const notes = input.records.customerNotes ?? []
  const mutations = context.notes
  const noteGroups = mutations && notes[0] ? [
    { ...actions.edit(notes[0]), runForNote: (note: CustomerNote) => actions.edit(note).run(note, context) },
    { ...actions.pin(notes[0]), runForNote: (note: CustomerNote) => actions.pin(note).run(note, mutations) },
    { ...actions.remove, runForNote: (note: CustomerNote) => actions.remove.run(note, mutations) },
  ].map((action): EntityActionDefinition<Customer, CustomerRowActionContext> => ({
    id: action.id,
    label: action.label,
    icon: action.icon,
    isAllowed: canManageCustomerNotes,
    isEnabled: () => true,
    run: () => {},
    children: notes.map((note): EntityActionChild<Customer, CustomerRowActionContext> => {
      const child = {
        id: `${action.id}.${note.id.replaceAll('-', '')}`,
        label: note.body.slice(0, 80),
        description: action.id === ENTITY_ACTION_IDS.customerPinNote ? actions.pin(note).label : action.label,
        run: () => action.runForNote(note),
      }
      return 'confirm' in action && action.confirm
        ? { ...child, destructive: true, confirm: actions.remove.confirm }
        : child
    }),
  })) : []

  const record = { ...customer, erasure: input.records.customerErasure ?? null }
  return buildCustomerPaletteContextActions(
    [
      ...createCustomerRowActions(input.translations.customers),
      salesOrder,
      freeInvoice,
      { ...startService, children: customerServiceVehicleChoices(customer.vehicles ?? []) },
      addVehicle,
      privacy,
      ...createCustomerGdprActions(input.translations.customers),
      grant,
      revoke,
      customerActions.setAdvertisingBlock,
      customerActions.removeAdvertisingBlock,
      customerActions.liftPrivacyObjection,
      customerActions.editPhones,
      merge,
      actions.create,
      ...noteGroups,
    ],
    input.access,
    record,
    context,
    input.translations.nav,
  )
}

function vehicleItems(input: PaletteSectionInput): PaletteContextAction[] {
  const vehicle = input.records.vehicle
  if (!vehicle) return []
  const t = input.translations.vehicles
  const context = input.runContexts.vehicle
  const { edit, recordMileage, startService, changeCustomer, addParty, addCampaign, addNotice, back, copyVin, decommission, reactivate, delete: remove, fetchData } = createVehiclePageActions(t)
  const onEnd = context.onEndParty
  const activeParties = input.records.vehicleParties?.filter((party) => party.is_active) ?? []
  const endAction = createVehiclePartyEndAction(t)
  const endPartyItems = onEnd ? mapRegistryActionsToPalette([{
    id: endAction.id,
    label: endAction.label,
    kind: 'run',
    isAllowed: canManageVehicleParties,
    isEnabled: () => activeParties.length > 0,
    run: () => {},
    children: activeParties.map((party) => ({
      destructive: endAction.destructive,
      confirm: endAction.confirm,
      id: `${endAction.id}.${party.id.replaceAll('-', '')}`,
      label: `${formatPartyCustomerName(party.customer)} · ${formatVehiclePartyRole(party.role)}`,
      run: () => endAction.run(party, { onEnd }),
    })),
  }], input.access, vehicle, { onEnd }, () => '') : []
  return [
    ...buildVehiclePaletteContextActions(
      [
        ...createVehicleRowActions(t),
        edit, recordMileage, startService, changeCustomer, addParty, addCampaign, addNotice, decommission, reactivate, remove,
        ...(context.pathname === APP_ROUTE_PATHS.vehicleDetail.replace(':id', vehicle.id) ? [back] : []),
      ],
      input.access,
      vehicle,
      context,
      input.translations.nav,
    ),
    ...endPartyItems,
    // AUT-3644: only with a data provider, so Cmd+K offers nothing that cannot run.
    ...(input.records.vehicleIdentityAvailable ? mapRegistryActionsToPalette([fetchData], input.access, vehicle, context, () => '') : []),
    ...(vehicle.vin ? mapRegistryActionsToPalette([copyVin], input.access, { vin: vehicle.vin }, undefined, () => '') : []),
    ...mapRegistryActionsToPalette(
      createVehicleNoticePaletteActions(t, input.records.vehicleNotices ?? []),
      input.access,
      { id: vehicle.id },
      context,
      () => '',
    ),
    ...(input.records.inspection
      ? mapRegistryActionsToPalette(
          Object.values(createVehicleInspectionActions(t)),
          input.access,
          { id: vehicle.id, ...input.records.inspection },
          context,
          () => '',
        )
      : []),
  ]
}

function estimateItems(input: PaletteSectionInput): PaletteContextAction[] {
  const estimate = input.records.estimate
  if (!estimate) return []
  return buildEstimatePaletteContextActions(
    createEstimateRowActions(input.translations.workshop),
    input.access,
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
    input.access,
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
    input.access,
    creditNote,
    input.runContexts.creditNote,
    input.translations.nav,
  )
}

function salesOrderItems(input: PaletteSectionInput): PaletteContextAction[] {
  const salesOrder = input.records.salesOrder
  if (!salesOrder) return []
  return buildSalesOrderPaletteContextActions(
    [...createSalesOrderRowActions(input.translations.sales), ...createSalesOrderPrintActions(input.translations.sales)],
    input.access,
    salesOrder,
    input.runContexts.salesOrder,
    input.translations.nav,
  )
}

function vehicleStockItems(input: PaletteSectionInput): PaletteContextAction[] {
  const vehicleStock = input.records.vehicleStock
  const runContext = input.runContexts.vehicleStock
  if (!vehicleStock || !runContext) return []
  const { back, listing, stockPrep, testDrive, sell, moveSite } = createVehicleStockDetailActions(input.translations.vehicleStock)
  const label = `${vehicleStock.year} ${vehicleStock.make} ${vehicleStock.model}`
  const group = () => input.translations.nav('globalSearch.contextActions.vehicleStock', { vehicle: label })
  // A sold car is a customer car: the API refuses the listing, preparation and sale (AUT-3598).
  const stockActions = vehicleStock.sold_sale ? [back] : [back, listing, stockPrep, testDrive, sell, moveSite]
  return [
    ...mapRegistryActionsToPalette(stockActions, input.access, vehicleStock, runContext, group),
    ...mapRegistryActionsToPalette(
      [createVehicleCostActions(input.translations.vehicleStock).add],
      input.access,
      vehicleStock,
      { openDialog: runContext.openCostDialog },
      group,
    ),
  ]
}

function purchaseOrderItems(input: PaletteSectionInput): PaletteContextAction[] {
  const purchaseOrder = input.records.purchaseOrder
  const runContext = input.runContexts.purchaseOrder
  if (!purchaseOrder || !runContext) return []
  const actions = createPurchaseOrderDetailActions(
    input.translations.finance,
    purchaseOrder.unbilledCount,
    purchaseOrder.status,
    purchaseOrder.supplier_change_pending,
  )
  return mapRegistryActionsToPalette(
    [actions.markAsSent, actions.send, actions.resend, actions.cancel, actions.viewPdf, actions.createBill, actions.receive, actions.reverseReceipt, actions.correctReceipt, actions.quickAdd, actions.edit, actions.deleteItem, actions.remove, ...orderFilePaletteActions(purchaseOrder.id)],
    input.access,
    purchaseOrder,
    runContext,
    () =>
      input.translations.nav('globalSearch.contextActions.purchaseOrder', {
        orderNo: purchaseOrder.order_number,
      }),
  )
}

function vendorItems(input: PaletteSectionInput): PaletteContextAction[] {
  const vendor = input.records.vendor
  const runContext = input.runContexts.vendor
  if (!vendor || !runContext) return []
  const detail = createVendorDetailActions(input.translations.finance, vendor.is_active)
  const list = createVendorListActions(input.translations.finance)
  return mapRegistryActionsToPalette(
    [detail.orderSetup, ...Object.values(createVendorOrderSetupActions(input.translations.finance)), ...orderSetupPaletteActions(vendor.id), createVendorArticleAssignAction(input.translations.finance), ...vendorArticlePaletteActions(vendor.id), detail.importPriceList, detail.newPurchaseOrder, detail.newPurchaseBill, detail.toggleActive, list.remove],
    input.access,
    vendor,
    runContext,
    () =>
      input.translations.nav('globalSearch.contextActions.vendor', {
        name: vendor.name,
      }),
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
  loaner_history: loanerHistoryItems,
  pick_tote_slip: toteSlipItems,
  planner_day_list: plannerDayListItems,
  booking_request: bookingRequestItems,
  credit_note: creditNoteItems,
  credit_note_request: () => [],
  sales_order: salesOrderItems,
  purchase_order: purchaseOrderItems,
  vendor: vendorItems,
  /** Published by the mounted form (`usePublishCurrentRecordActions`), not derived from the route. */
  purchase_bill: () => [],
  stock_transfer: () => [],
  inventory_count: () => [],
  invoice: ({ records, access, translations, runContexts }) => {
    if (!records.invoice || !runContexts.invoice) return []
    return mapRegistryActionsToPalette(
      [createInvoiceDownloadAction(translations.sales), invoiceOpenWorkshopOrderAction(translations.sales)],
      access,
      records.invoice,
      runContexts.invoice,
      ({ label }) => records.invoice?.invoice_number ?? label,
    )
  },
  vehicle_stock: vehicleStockItems,
  vehicle_stock_list: () => [],
  transport_claim_list: () => [],
  vehicle_purchase: () => [],
  vehicle_listing: () => [],
  vehicle_sale: () => [],
  vehicle_order: () => [],
  hr_leave: () => [],
  hr_employee: () => [],
  workshop_holiday: () => [],
  import_job: () => [],
}

function paletteItems(input: PaletteSectionInput): PaletteContextAction[] {
  if (input.ref.entity === 'workshop_order' && !can(input.access, 'workshop.order.read')) {
    return technicianOrderItems(input)
  }
  return PALETTE_ITEMS[input.ref.entity](input)
}

export function buildPaletteContextSection(
  ref: GlobalSearchRecordRef,
  access: Access,
  query: string,
  records: PaletteRecords,
  translations: PaletteContextTranslations,
  runContexts: PaletteContextRunContexts,
  mountedActions: PaletteContextAction[] = [],
  /** Steps the open page has blocked: they stay visible but cannot run past it from here. */
  blockedIds: readonly string[] = [],
): PaletteContextActionSection | null {
  // A page built with `useRecordActions` offers its steps itself: the same step is listed once, as the page runs it.
  const items = [...paletteItems({ ref, access, records, translations, runContexts }), ...mountedActions]
    .map((item) => (isStepBlocked(blockedIds, item.id) ? { ...item, disabled: true } : item))
  const filtered = filterPaletteContextActions(
    [...new Map(items.map((item) => [item.id, item])).values()],
    query,
  )
  if (filtered.length === 0) return null
  return { heading: translations.nav('globalSearch.contextActions.heading'), items: filtered }
}
