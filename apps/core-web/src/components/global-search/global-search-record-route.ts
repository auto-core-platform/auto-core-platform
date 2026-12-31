import { matchPath } from 'react-router-dom'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export type GlobalSearchRecordRef =
  | { entity: 'workshop_order'; id: string }
  | { entity: 'customer'; id: string }
  | { entity: 'vehicle'; id: string }
  | { entity: 'tyre_set'; id: string }
  /** `credit_note_request` is a focused open request above the credit note list; the queue publishes its decisions. */
  | { entity: 'credit_note' | 'credit_note_request'; id: string }
  | { entity: 'invoice'; id: string; fromList?: boolean }
  | { entity: 'sales_order'; id: string }
  | { entity: 'purchase_order'; id: string }
  | { entity: 'vendor'; id: string }
  /** A purchase bill: the form (`new` or a draft id) publishes quick-cost actions, a booked bill its payment actions. */
  | { entity: 'purchase_bill'; id: string }
  /** An estimate version of the estimates list, known only while its row has focus. */
  | { entity: 'estimate'; id: string }
  /** The loaner fleet page: the focused fleet row, or an empty id for the page-level actions. */
  | { entity: 'loaner_vehicle'; id: string }
  | { entity: 'loaner_booking'; id: string }
  /** The tote slip print page of a pick order (the id is the order id). */
  | { entity: 'pick_tote_slip'; id: string }
  /** The booking request list: page-level accept and reject actions (the id stays empty). */
  | { entity: 'booking_request' | 'loaner_history'; id: string }
  /** The printable day list of the planner: prints like its page button (the id stays empty). */
  | { entity: 'planner_day_list'; id: string }
  | { entity: 'vehicle_stock'; id: string }
  /** A focused row of the vehicle stock list (a draft purchase id, or a stock vehicle id). */
  | { entity: 'vehicle_stock_list'; id: string }
  | { entity: 'transport_claim_list'; id: string }
  | { entity: 'vehicle_purchase'; id: string }
  | { entity: 'vehicle_order'; id: string }
  | { entity: 'vehicle_listing'; id: string }
  | { entity: 'vehicle_sale'; id: string }
  /** A focused leave booking on the leave page. */
  | { entity: 'hr_leave'; id: string }
  /** A focused employee row on the employees page. */
  | { entity: 'hr_employee'; id: string }
  /** A focused holiday row of the workshop hours settings. */
  | { entity: 'workshop_holiday'; id: string }
  /** A focused row of the import history. */
  | { entity: 'import_job'; id: string }
  | { entity: 'stock_transfer'; id: string }
  /** A count's detail page publishes one recount action per visible line (`usePublishMountedRecordActions`). */
  | { entity: 'inventory_count'; id: string }

const RESERVED_VEHICLE_DETAIL_SEGMENTS = new Set([
  APP_ROUTE_PATHS.vehiclePickerlDue.replace('/vehicles/', ''),
  APP_ROUTE_PATHS.vehicleGewaehrleistungDue.replace('/vehicles/', ''),
  APP_ROUTE_PATHS.vehicleOpenCampaigns.replace('/vehicles/', ''),
  APP_ROUTE_PATHS.vehicleOldPayers.replace('/vehicles/', ''),
  APP_ROUTE_PATHS.vehicleStockAlias.replace('/vehicles/', ''),
])

const RESERVED_SALES_ORDER_DETAIL_SEGMENTS = new Set([
  APP_ROUTE_PATHS.salesOrderNew.replace(`${APP_ROUTE_PATHS.salesOrders}/`, ''),
])

const RESERVED_VEHICLE_STOCK_DETAIL_SEGMENTS = new Set([
  APP_ROUTE_PATHS.vehicleStockReports.replace(`${APP_ROUTE_PATHS.vehicleStock}/`, ''),
  APP_ROUTE_PATHS.vehicleOrders.replace(`${APP_ROUTE_PATHS.vehicleStock}/`, ''),
])

const RESERVED_VEHICLE_ORDER_SEGMENTS = new Set(['new'])

const RESERVED_VEHICLE_PURCHASE_SEGMENTS = new Set(['new'])
const RESERVED_VEHICLE_SALE_SEGMENTS = new Set(['new'])

const RESERVED_PURCHASE_ORDER_DETAIL_SEGMENTS = new Set([
  APP_ROUTE_PATHS.purchaseOrderShortages.replace(`${APP_ROUTE_PATHS.purchaseOrders}/`, ''),
  APP_ROUTE_PATHS.purchaseOrderNew.replace(`${APP_ROUTE_PATHS.purchaseOrders}/`, ''),
  APP_ROUTE_PATHS.purchaseOrderWithoutOrder.replace(`${APP_ROUTE_PATHS.purchaseOrders}/`, ''),
  APP_ROUTE_PATHS.purchaseOrderDelivery.replace(`${APP_ROUTE_PATHS.purchaseOrders}/`, ''),
])

const DETAIL_ROUTE_ENTITIES: ReadonlyArray<{
  path: string
  /**
   * Page-level records have no id in their path, and request rows are resolved as focused rows. Excluding them
   * also keeps the union small enough to assign.
   */
  entity: Exclude<GlobalSearchRecordRef['entity'], 'booking_request' | 'loaner_history' | 'credit_note_request' | 'planner_day_list'>
  reservedSegments?: ReadonlySet<string>
}> = [
  { path: APP_ROUTE_PATHS.workshopLoanerBookingPrint, entity: 'loaner_booking' },
  { path: APP_ROUTE_PATHS.workshopOrderDetail, entity: 'workshop_order' },
  { path: APP_ROUTE_PATHS.workshopOrderWarrantyClaims, entity: 'workshop_order' },
  { path: APP_ROUTE_PATHS.tyreStorageDetail, entity: 'tyre_set' },
  { path: APP_ROUTE_PATHS.stockTransferDetail, entity: 'stock_transfer' },
  { path: APP_ROUTE_PATHS.inventoryCountDetail, entity: 'inventory_count' },
  { path: APP_ROUTE_PATHS.customerDetail, entity: 'customer' },
  { path: APP_ROUTE_PATHS.vehicleDetail, entity: 'vehicle', reservedSegments: RESERVED_VEHICLE_DETAIL_SEGMENTS },
  { path: APP_ROUTE_PATHS.creditNoteDetail, entity: 'credit_note' },
  { path: APP_ROUTE_PATHS.salesOrderDetail, entity: 'sales_order', reservedSegments: RESERVED_SALES_ORDER_DETAIL_SEGMENTS },
  { path: APP_ROUTE_PATHS.vehicleOrderDetail, entity: 'vehicle_order', reservedSegments: RESERVED_VEHICLE_ORDER_SEGMENTS },
  { path: APP_ROUTE_PATHS.vehicleStockPurchaseDetail, entity: 'vehicle_purchase', reservedSegments: RESERVED_VEHICLE_PURCHASE_SEGMENTS },
  { path: APP_ROUTE_PATHS.vehicleStockSaleDetail, entity: 'vehicle_sale', reservedSegments: RESERVED_VEHICLE_SALE_SEGMENTS },
  { path: APP_ROUTE_PATHS.purchaseOrderDetail, entity: 'purchase_order', reservedSegments: RESERVED_PURCHASE_ORDER_DETAIL_SEGMENTS },
  { path: APP_ROUTE_PATHS.vendorDetail, entity: 'vendor' },
  { path: APP_ROUTE_PATHS.purchaseBillDetail, entity: 'purchase_bill' },
]

const FOCUSED_LIST_ROUTES = [
  { path: APP_ROUTE_PATHS.workshopEstimates, entity: 'estimate' },
  { path: APP_ROUTE_PATHS.salesOrders, entity: 'sales_order' },
  { path: APP_ROUTE_PATHS.purchaseOrders, entity: 'purchase_order' },
  { path: APP_ROUTE_PATHS.vendors, entity: 'vendor' },
  { path: APP_ROUTE_PATHS.customers, entity: 'customer' },
  { path: APP_ROUTE_PATHS.vehicles, entity: 'vehicle' },
  { path: APP_ROUTE_PATHS.vehicleStock, entity: 'vehicle_stock_list' },
  { path: APP_ROUTE_PATHS.vehicleStockTransportDamages, entity: 'transport_claim_list' },
  { path: APP_ROUTE_PATHS.hrLeave, entity: 'hr_leave' },
  { path: APP_ROUTE_PATHS.hrEmployees, entity: 'hr_employee' },
  { path: `${APP_ROUTE_PATHS.settings}/hours`, entity: 'workshop_holiday' },
  { path: `${APP_ROUTE_PATHS.settings}/data-import`, entity: 'import_job' },
] as const

function focusedListRecord(pathname: string, id: string | null | undefined): GlobalSearchRecordRef | null {
  if (!id) return null
  const route = FOCUSED_LIST_ROUTES.find(({ path }) => matchPath({ path, end: true }, pathname))
  return route ? { entity: route.entity, id } : null
}

/** Marks the `data-row-id` of a request row, which shares its page with the credit note rows. */
export const CREDIT_NOTE_REQUEST_ROW_PREFIX = 'credit-note-request:'

function focusedCreditNotesPageRecord(id: string): GlobalSearchRecordRef {
  return id.startsWith(CREDIT_NOTE_REQUEST_ROW_PREFIX)
    ? { entity: 'credit_note_request', id: id.slice(CREDIT_NOTE_REQUEST_ROW_PREFIX.length) }
    : { entity: 'credit_note', id }
}

function focusedSalesListRecord(pathname: string, id: string | null | undefined): GlobalSearchRecordRef | null {
  if (!id) return null
  if (matchPath(APP_ROUTE_PATHS.creditNotes, pathname)) return focusedCreditNotesPageRecord(id)
  if (matchPath(APP_ROUTE_PATHS.salesInvoices, pathname)) return { entity: 'invoice', id, fromList: true }
  return null
}

export function parseGlobalSearchRecordRef(
  pathname: string,
  focusedListRowId?: string | null,
): GlobalSearchRecordRef | null {
  const focused = focusedListRecord(pathname, focusedListRowId) ?? focusedSalesListRecord(pathname, focusedListRowId)
  if (focused) return focused

  if (matchPath({ path: APP_ROUTE_PATHS.workshopLoanerVehicles, end: true }, pathname)) {
    return { entity: 'loaner_vehicle', id: focusedListRowId ?? '' }
  }

  if (matchPath({ path: APP_ROUTE_PATHS.workshopLoanerWhoHad, end: true }, pathname)) {
    return { entity: 'loaner_history', id: '' }
  }

  if (matchPath({ path: APP_ROUTE_PATHS.workshopPlannerDayList, end: true }, pathname)) {
    return { entity: 'planner_day_list', id: '' }
  }

  if (matchPath({ path: APP_ROUTE_PATHS.workshopBookingRequests, end: true }, pathname)) {
    return { entity: 'booking_request', id: '' }
  }

  for (const route of DETAIL_ROUTE_ENTITIES) {
    const id = matchPath({ path: route.path, end: true }, pathname)?.params.id
    if (id && !route.reservedSegments?.has(id)) {
      return { entity: route.entity, id } as GlobalSearchRecordRef
    }
  }

  const toteSlipOrderId = matchPath({ path: APP_ROUTE_PATHS.workshopPickToteSlip, end: true }, pathname)?.params.orderId
  if (toteSlipOrderId) {
    return { entity: 'pick_tote_slip', id: toteSlipOrderId }
  }

  const listingVehicleId = matchPath(
    { path: APP_ROUTE_PATHS.vehicleStockListing, end: true },
    pathname,
  )?.params.vehicleId
  if (listingVehicleId) {
    return { entity: 'vehicle_listing', id: listingVehicleId }
  }

  const vehicleStockId = matchPath(
    { path: APP_ROUTE_PATHS.vehicleStockDetail, end: true },
    pathname,
  )?.params.vehicleId
  if (vehicleStockId && !RESERVED_VEHICLE_STOCK_DETAIL_SEGMENTS.has(vehicleStockId)) {
    return { entity: 'vehicle_stock', id: vehicleStockId }
  }

  return parseInvoiceRecordRef(pathname)
}

/** Fixed pages below the invoice list: their last segment is no invoice id. */
const RESERVED_INVOICE_PATHS = [APP_ROUTE_PATHS.salesInvoiceNew, APP_ROUTE_PATHS.salesInvoiceCollective]

function parseInvoiceRecordRef(pathname: string): GlobalSearchRecordRef | null {
  const invoice = matchPath(APP_ROUTE_PATHS.salesInvoiceEdit, pathname)
    ?? matchPath(APP_ROUTE_PATHS.salesInvoiceDetail, pathname)
  if (invoice?.params.id && !RESERVED_INVOICE_PATHS.some((path) => matchPath(path, pathname))) {
    return { entity: 'invoice', id: invoice.params.id }
  }

  return null
}
