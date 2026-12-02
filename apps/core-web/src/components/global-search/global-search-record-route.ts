import { matchPath } from 'react-router-dom'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export type GlobalSearchRecordRef =
  | { entity: 'workshop_order'; id: string }
  | { entity: 'customer'; id: string }
  | { entity: 'vehicle'; id: string }
  | { entity: 'tyre_set'; id: string }
  | { entity: 'credit_note'; id: string }
  | { entity: 'invoice'; id: string; fromList?: boolean }
  | { entity: 'sales_order'; id: string }
  /** An estimate version of the estimates list, known only while its row has focus. */
  | { entity: 'estimate'; id: string }

const RESERVED_VEHICLE_DETAIL_SEGMENTS = new Set([
  APP_ROUTE_PATHS.vehiclePickerlDue.replace('/vehicles/', ''),
  APP_ROUTE_PATHS.vehicleGewaehrleistungDue.replace('/vehicles/', ''),
  APP_ROUTE_PATHS.vehicleStockAlias.replace('/vehicles/', ''),
])

const RESERVED_SALES_ORDER_DETAIL_SEGMENTS = new Set([
  APP_ROUTE_PATHS.salesOrderNew.replace(`${APP_ROUTE_PATHS.salesOrders}/`, ''),
])

const FOCUSED_LIST_ROUTES = [
  { path: APP_ROUTE_PATHS.workshopEstimates, entity: 'estimate' },
  { path: APP_ROUTE_PATHS.salesOrders, entity: 'sales_order' },
  { path: APP_ROUTE_PATHS.customers, entity: 'customer' },
  { path: APP_ROUTE_PATHS.vehicles, entity: 'vehicle' },
] as const

function focusedListRecord(pathname: string, id: string | null | undefined): GlobalSearchRecordRef | null {
  if (!id) return null
  const route = FOCUSED_LIST_ROUTES.find(({ path }) => matchPath({ path, end: true }, pathname))
  return route ? { entity: route.entity, id } : null
}

export function parseGlobalSearchRecordRef(
  pathname: string,
  focusedListRowId?: string | null,
): GlobalSearchRecordRef | null {
  const focused = focusedListRecord(pathname, focusedListRowId)
  if (focused) return focused

  const workshopOrder = matchPath({ path: APP_ROUTE_PATHS.workshopOrderDetail, end: true }, pathname)
  if (workshopOrder?.params.id) {
    return { entity: 'workshop_order', id: workshopOrder.params.id }
  }

  const tyreSet = matchPath({ path: APP_ROUTE_PATHS.tyreStorageDetail, end: true }, pathname)
  if (tyreSet?.params.id) {
    return { entity: 'tyre_set', id: tyreSet.params.id }
  }

  const customer = matchPath({ path: APP_ROUTE_PATHS.customerDetail, end: true }, pathname)
  if (customer?.params.id) {
    return { entity: 'customer', id: customer.params.id }
  }

  const vehicle = matchPath({ path: APP_ROUTE_PATHS.vehicleDetail, end: true }, pathname)
  const vehicleId = vehicle?.params.id
  if (vehicleId && !RESERVED_VEHICLE_DETAIL_SEGMENTS.has(vehicleId)) {
    return { entity: 'vehicle', id: vehicleId }
  }

  return parseSalesRecordRef(pathname, focusedListRowId)
}

function parseSalesRecordRef(
  pathname: string,
  focusedListRowId?: string | null,
): GlobalSearchRecordRef | null {
  if (focusedListRowId && matchPath(APP_ROUTE_PATHS.creditNotes, pathname)) {
    return { entity: 'credit_note', id: focusedListRowId }
  }

  if (focusedListRowId && matchPath(APP_ROUTE_PATHS.salesInvoices, pathname)) {
    return { entity: 'invoice', id: focusedListRowId, fromList: true }
  }

  const creditNote = matchPath({ path: APP_ROUTE_PATHS.creditNoteDetail, end: true }, pathname)
  if (creditNote?.params.id) {
    return { entity: 'credit_note', id: creditNote.params.id }
  }

  const salesOrder = matchPath({ path: APP_ROUTE_PATHS.salesOrderDetail, end: true }, pathname)
  const salesOrderId = salesOrder?.params.id
  if (salesOrderId && !RESERVED_SALES_ORDER_DETAIL_SEGMENTS.has(salesOrderId)) {
    return { entity: 'sales_order', id: salesOrderId }
  }

  return parseInvoiceRecordRef(pathname)
}

function parseInvoiceRecordRef(pathname: string): GlobalSearchRecordRef | null {
  const invoice = matchPath(APP_ROUTE_PATHS.salesInvoiceEdit, pathname)
    ?? matchPath(APP_ROUTE_PATHS.salesInvoiceDetail, pathname)
  if (invoice?.params.id && !matchPath(APP_ROUTE_PATHS.salesInvoiceNew, pathname)) {
    return { entity: 'invoice', id: invoice.params.id }
  }

  return null
}
