import { isHuAuDue } from '@/lib/i18n/inspection-wording'
import { useLoanerProtocol } from '@/api/loaner-protocol'
import type { CustomerDetailResponse } from '@/pages/customers/customer-detail-model'
import { useCustomer, useCustomerNotes } from '@/api/customers'
import { useCustomerErasureStatus } from '@/api/customer-gdpr'
import { useInvoice } from '@/api/sales'
import { useSalesOrder } from '@/api/sales-orders'
import { useTyreSet } from '@/api/tyre-storage'
import { useCreditNote } from '@/api/useCreditNotes'
import { useOpenPickerlWorkshopOrder, useVehicle, useVehicleIdentityLookup, useVehicleParties } from '@/api/vehicles'
import { useInspectionSourceConnections } from '@/api/vehicle-inspection-imports'
import { can, type Access } from '@/access/access'
import { canEraseCustomerData, canManageCustomerNotes, canManageVehicleParties, canOpenBackOfficeDetail, canResolveVehicleIdentity } from '@/features/actions/action-role-predicates'
import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import { useWorkshopOrder } from '@/api/workshop'
import { latestDownloadableEstimateVersion, latestEstimateVersion } from '@/features/actions/work-order-estimate-actions'
import { useSignatureOptions, useSignatureRequests } from '@/api/estimate-signature'
import {
  draftPreviewState,
  type WorkshopEstimate,
  useWorkshopEstimateVersion,
  useWorkshopOrderEstimate,
} from '@/api/workshop-estimates'
import { usePurchaseOrder } from '@/api/purchase-orders'
import { useUnbilledReceipts } from '@/api/usePurchaseInvoices'
import { deliveredUnbilledCount } from '@/features/purchase-bills/billed-goods'
import { useVendor } from '@/api/vendors'
import { useOrderFiles } from '@/api/order-files'
import { useVehicleNotices } from '@/api/vehicle-notices'
import { selectNoticeTargets } from '@/pages/vehicles/vehicle-notice-model'
import { useWarrantyApprovals } from '@/api/warranty-approvals'
import { useWarrantyClaims } from '@/api/warranty-claims'
import { useAuthSession } from '@/api/auth-session'
import { useBookingRequestHistory, useBookingRequests } from '@/api/online-booking'
import { useOpenLoanerFees } from '@/api/loaner-fees'
import { useOrderDamageRepair } from '@/pages/workshop/components/use-order-damage-repair'
import { useLoanerBooking, useLoanerBookings, useLoanerFleet, useLoanerVehicleDamages } from '@/api/loaner-vehicles'
import { useVehicleStockActionRecord } from '@/features/actions/vehicle-stock-prep-orders'
import type { GlobalSearchRecordRef } from './global-search-record-route'

/** The id of the record when the palette is open on a record of that entity, else an empty id (no fetch). */
function idOfEntity(recordRef: GlobalSearchRecordRef | null, entity: GlobalSearchRecordRef['entity'], enabled: boolean) {
  return enabled && recordRef?.entity === entity ? recordRef.id : ''
}

/** Fleet, bookings and open cost behind the loaner page's sub-menu actions. */
function useLoanerPaletteLists(enabled: boolean, access: Access | null | undefined, focusedId: string) {
  const fleet = useLoanerFleet(undefined, { enabled })
  const bookings = useLoanerBookings(undefined, { enabled })
  const fees = useOpenLoanerFees({ enabled: enabled && can(access, 'loaner.booking.read') })
  const focused = fleet.data?.data.find((vehicle) => vehicle.id === focusedId)
  const damages = useLoanerVehicleDamages(can(access, 'loaner.vehicle.update') ? focused?.id : null)
  return {
    loanerDamages: damages.data?.data,
    loanerFleet: fleet.data?.data,
    loanerBookings: bookings.data?.data,
    loanerFees: fees.data?.data,
    isLoadingLoaners: fleet.isLoading || bookings.isLoading,
  }
}

/** Open requests for the decisions and the newest decided ones for the Sperrvermerk, only on the request page. */
function useBookingRequestPaletteLists(enabled: boolean) {
  // The open list is refused while booking is off; the history stays readable for the Sperrvermerk.
  const bookingOn = useAuthSession().data?.onlineBookingEnabled !== false
  const open = useBookingRequests({ enabled: enabled && bookingOn })
  const decided = useBookingRequestHistory('', { enabled })
  return {
    bookingRequests: open.data,
    isLoadingBookingRequests: open.isLoading,
    decidedBookingRequests: decided.data?.pages.flatMap((page) => page.items),
  }
}

/**
 * Lists behind the sub-menu actions: the order's warranty claims, and the loaner fleet and bookings. The
 * loaner page has page-level actions without a focused row, so its lists load whenever it is the record page.
 */
function usePaletteActionLists(recordRef: GlobalSearchRecordRef | null, enabled: boolean, access: Access | null | undefined) {
  const warrantyClaimsQuery = useWarrantyClaims(idOfEntity(recordRef, 'workshop_order', enabled))
  const warrantyApprovalsQuery = useWarrantyApprovals(
    can(access, 'warranty_claim.read') ? idOfEntity(recordRef, 'workshop_order', enabled) : '',
  )
  const loanerLists = useLoanerPaletteLists(
    enabled && recordRef?.entity === 'loaner_vehicle',
    access,
    idOfEntity(recordRef, 'loaner_vehicle', enabled),
  )
  const bookingRequestLists = useBookingRequestPaletteLists(enabled && recordRef?.entity === 'booking_request')
  return {
    ...bookingRequestLists,
    ...loanerLists,
    warrantyClaims: warrantyClaimsQuery.data?.data,
    warrantyApprovals: warrantyApprovalsQuery.data?.data,
  }
}

/** Parties and open notices the palette offers to roles that can manage them; others fetch nothing. */
function useVehicleManagementPaletteData(vehicleId: string, access: Access | null | undefined) {
  const managedId = canManageVehicleParties(access) ? vehicleId : ''
  return {
    parties: useVehicleParties(managedId).data?.data,
    notices: useVehicleNotices(managedId, 'OPEN').data?.data,
  }
}

/** The customer with its notes, and for administrators the recorded erasure request (AUT-2819). */
function useCustomerPaletteData(customerId: string, access: Access | null | undefined) {
  const customerQuery = useCustomer<CustomerDetailResponse>(customerId)
  const notes = useCustomerNotes(customerId, canManageCustomerNotes(access))
  const erasure = useCustomerErasureStatus(customerId, customerId !== '' && canEraseCustomerData(access))
  return {
    customer: customerQuery.data,
    notes: notes.data?.data,
    erasure: erasure.data,
    isLoading: customerQuery.isLoading,
  }
}

/** A German HU/AU vehicle has no §57a actions, also for a viewer at an Austrian site (AUT-4309). */
function canInspect(vehicleId: string, due: unknown, access: Access | null | undefined, enabled: boolean) {
  return enabled && !isHuAuDue(due) && canRecordVehicleInspection(access) && Boolean(vehicleId)
}

function useVehiclePaletteData(vehicleId: string, access: Access | null | undefined, inspectionEnabled: boolean) {
  const vehicleQuery = useVehicle(vehicleId)
  const { parties: vehicleParties, notices: vehicleNotices } = useVehicleManagementPaletteData(vehicleId, access)
  const canInspectVehicle = canInspect(vehicleId, vehicleQuery.data?.pickerl_due, access, inspectionEnabled)
  const identityLookup = useVehicleIdentityLookup('', Boolean(vehicleId) && canResolveVehicleIdentity(access))
  const inspectionConnections = useInspectionSourceConnections(canInspectVehicle)
  const openInspectionOrder = useOpenPickerlWorkshopOrder(canInspectVehicle ? vehicleId : '')
  return {
    query: vehicleQuery,
    parties: vehicleParties,
    notices: vehicleNotices,
    identityAvailable: identityLookup.data?.available === true,
    ...(canInspectVehicle ? {
      inspection: {
        connectionId: inspectionConnections.data?.data[0]?.id,
        openOrder: openInspectionOrder.data,
      },
    } : {}),
  }
}

/** Whether the open draft of the order's estimate has no lines yet; sending it would fail (AUT-1932). */
function useLatestDraftLineState(estimate: WorkshopEstimate | null | undefined) {
  const latest = latestEstimateVersion(estimate ?? null)
  const query = useWorkshopEstimateVersion(latest?.status === 'DRAFT' ? latest.id : null)
  return { hasNoLines: draftPreviewState(query.data).hasNoLines, isLoading: query.isLoading }
}

function lastSentVersionRef(estimate: WorkshopEstimate | null | undefined) {
  const version = latestDownloadableEstimateVersion(estimate ?? null)
  return { versionId: version?.id ?? null, isSent: version?.status === 'SENT' }
}

/** The newest autosign request and the send options of the order's last sent version, for the KVA signature actions. */
function useOrderSignaturePaletteData(estimate: WorkshopEstimate | null | undefined, access: Access | null | undefined) {
  const { versionId, isSent } = lastSentVersionRef(estimate)
  const canRequest = can(access, 'workshop.estimate.signature.request')
  const requests = useSignatureRequests(versionId, canRequest)
  const options = useSignatureOptions(versionId, canRequest && isSent)
  return { request: requests.data?.[0] ?? null, options: options.data ?? null }
}

function useOrderPaletteData(workshopOrderId: string, access: Access | null | undefined) {
  const orderQuery = useWorkshopOrder(workshopOrderId)
  const estimateQuery = useWorkshopOrderEstimate(workshopOrderId)
  const draft = useLatestDraftLineState(estimateQuery.data)
  const notices = useVehicleNotices(canOpenBackOfficeDetail(access) ? (orderQuery.data?.vehicle?.id ?? '') : '', 'OPEN')
  const signature = useOrderSignaturePaletteData(estimateQuery.data, access)
  const orderDamageRepair = useOrderDamageRepair(orderQuery.data)
  return {
    orderDamageRepair,
    order: orderQuery.data,
    noticeTargets: selectNoticeTargets(notices.data?.data ?? []),
    workOrderEstimate: estimateQuery.data,
    workOrderDraftHasNoLines: draft.hasNoLines,
    workOrderSignature: signature,
    isLoading: orderQuery.isLoading || estimateQuery.isLoading || draft.isLoading,
  }
}

function listInvoiceId(recordRef: GlobalSearchRecordRef | null, enabled: boolean): string {
  return enabled && recordRef?.entity === 'invoice' && recordRef.fromList ? recordRef.id : ''
}

function usePurchaseOrderPaletteData(purchaseOrderId: string) {
  const purchaseOrderQuery = usePurchaseOrder(purchaseOrderId)
  const unbilledReceiptsQuery = useUnbilledReceipts(purchaseOrderQuery.data?.vendor_id, undefined, {
    purchaseOrderId: purchaseOrderQuery.data?.id,
  })
  // AUT-4579: an order sent by file offers neither send nor mark as sent.
  const orderFilesQuery = useOrderFiles(purchaseOrderId)
  const perFile = orderFilesQuery.data?.perFile === true
  const unbilledCount = purchaseOrderQuery.data
    ? deliveredUnbilledCount(unbilledReceiptsQuery.data ?? [], purchaseOrderQuery.data.order_number)
    : 0
  return {
    purchaseOrder: purchaseOrderQuery.data
      ? { ...purchaseOrderQuery.data, unbilledCount, perFile }
      : undefined,
    isLoading: purchaseOrderQuery.isLoading || orderFilesQuery.isLoading,
  }
}

function isRecordContextLoading(
  recordRef: GlobalSearchRecordRef | null,
  enabled: boolean,
  loadingByEntity: Record<GlobalSearchRecordRef['entity'], boolean>,
) {
  return recordRef ? enabled && loadingByEntity[recordRef.entity] : false
}

export function useGlobalSearchRecordData(recordRef: GlobalSearchRecordRef | null, enabled: boolean, access: Access | null | undefined, inspectionEnabled: boolean) {
  const orderData = useOrderPaletteData(idOfEntity(recordRef, 'workshop_order', enabled), access)
  const { isLoadingLoaners, isLoadingBookingRequests, ...actionLists } = usePaletteActionLists(recordRef, enabled, access)
  const loanerBookingQuery = useLoanerBooking(idOfEntity(recordRef, 'loaner_booking', enabled))
  const loanerProtocolQuery = useLoanerProtocol(idOfEntity(recordRef, 'loaner_booking', enabled))
  const customerData = useCustomerPaletteData(idOfEntity(recordRef, 'customer', enabled), access)
  const vehicleId = idOfEntity(recordRef, 'vehicle', enabled)
  const { query: vehicleQuery, parties: vehicleParties, notices: vehicleNotices, identityAvailable, inspection } = useVehiclePaletteData(vehicleId, access, inspectionEnabled)
  const estimateQuery = useWorkshopEstimateVersion(idOfEntity(recordRef, 'estimate', enabled) || null)
  const tyreSetQuery = useTyreSet(idOfEntity(recordRef, 'tyre_set', enabled))
  const creditNoteQuery = useCreditNote(idOfEntity(recordRef, 'credit_note', enabled))
  const invoiceQuery = useInvoice(listInvoiceId(recordRef, enabled))
  const salesOrderQuery = useSalesOrder(idOfEntity(recordRef, 'sales_order', enabled))
  const vehicleStock = useVehicleStockActionRecord(idOfEntity(recordRef, 'vehicle_stock', enabled))
  const purchaseOrderData = usePurchaseOrderPaletteData(idOfEntity(recordRef, 'purchase_order', enabled))
  const vendorQuery = useVendor(idOfEntity(recordRef, 'vendor', enabled))

  const loadingByEntity: Record<GlobalSearchRecordRef['entity'], boolean> = {
    workshop_order: orderData.isLoading,
    customer: customerData.isLoading,
    vehicle: vehicleQuery.isLoading,
    estimate: estimateQuery.isLoading,
    tyre_set: tyreSetQuery.isLoading,
    loaner_vehicle: isLoadingLoaners,
    loaner_booking: loanerBookingQuery.isLoading,
    loaner_history: false,
    pick_tote_slip: false,
    planner_day_list: false,
    booking_request: isLoadingBookingRequests,
    credit_note: creditNoteQuery.isLoading,
    credit_note_request: false,
    sales_order: salesOrderQuery.isLoading,
    purchase_order: purchaseOrderData.isLoading,
    vendor: vendorQuery.isLoading,
    purchase_bill: false,
    invoice: invoiceQuery.isLoading,
    vehicle_stock: vehicleStock.isLoading,
    vehicle_stock_list: false,
    transport_claim_list: false,
    vehicle_purchase: false,
    vehicle_listing: false,
    vehicle_sale: false,
    vehicle_order: false,
    hr_leave: false,
    hr_employee: false,
    workshop_holiday: false,
    import_job: false,
    stock_transfer: false,
    inventory_count: false,
  }

  return {
    order: orderData.order,
    workOrderEstimate: orderData.workOrderEstimate,
    workOrderDraftHasNoLines: orderData.workOrderDraftHasNoLines,
    workOrderSignature: orderData.workOrderSignature,
    ...actionLists,
    loanerBooking: loanerBookingQuery.data,
    loanerProtocol: loanerProtocolQuery.data,
    customer: customerData.customer,
    customerNotes: customerData.notes,
    customerErasure: customerData.erasure,
    vehicle: vehicleQuery.data,
    vehicleParties,
    vehicleNotices,
    vehicleIdentityAvailable: identityAvailable,
    noticeTargets: orderData.noticeTargets,
    inspection,
    estimate: estimateQuery.data,
    tyreSet: tyreSetQuery.data,
    creditNote: creditNoteQuery.data,
    salesOrder: salesOrderQuery.data,
    purchaseOrder: purchaseOrderData.purchaseOrder,
    vendor: vendorQuery.data,
    invoice: invoiceQuery.data,
    vehicleStock: vehicleStock.record,
    isLoadingContext: isRecordContextLoading(recordRef, enabled, loadingByEntity),
  }
}
