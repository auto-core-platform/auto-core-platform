import { matchPath } from 'react-router-dom'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export type GlobalSearchRecordRef =
  | { entity: 'workshop_order'; id: string }
  | { entity: 'customer'; id: string }
  | { entity: 'vehicle'; id: string }
  | { entity: 'tyre_set'; id: string }
  | { entity: 'credit_note'; id: string }
  | { entity: 'sales_order'; id: string }
  /** An estimate version of the estimates list, known only while its row has focus. */
  | { entity: 'estimate'; id: string }
  /** The loaner fleet page: the focused fleet row, or an empty id for the page-level actions. */
  | { entity: 'loaner_vehicle'; id: string }
  | { entity: 'loaner_booking'; id: string }

const RESERVED_VEHICLE_DETAIL_SEGMENTS = new Set([
  APP_ROUTE_PATHS.vehiclePickerlDue.replace('/vehicles/', ''),
  APP_ROUTE_PATHS.vehicleGewaehrleistungDue.replace('/vehicles/', ''),
  APP_ROUTE_PATHS.vehicleStockAlias.replace('/vehicles/', ''),
])

const RESERVED_SALES_ORDER_DETAIL_SEGMENTS = new Set([
  APP_ROUTE_PATHS.salesOrderNew.replace(`${APP_ROUTE_PATHS.salesOrders}/`, ''),
])

const DETAIL_ROUTE_ENTITIES: ReadonlyArray<{
  path: string
  entity: GlobalSearchRecordRef['entity']
  reservedSegments?: ReadonlySet<string>
}> = [
  { path: APP_ROUTE_PATHS.workshopLoanerBookingPrint, entity: 'loaner_booking' },
  { path: APP_ROUTE_PATHS.workshopOrderDetail, entity: 'workshop_order' },
  { path: APP_ROUTE_PATHS.workshopOrderWarrantyClaims, entity: 'workshop_order' },
  { path: APP_ROUTE_PATHS.tyreStorageDetail, entity: 'tyre_set' },
  { path: APP_ROUTE_PATHS.customerDetail, entity: 'customer' },
  { path: APP_ROUTE_PATHS.vehicleDetail, entity: 'vehicle', reservedSegments: RESERVED_VEHICLE_DETAIL_SEGMENTS },
  { path: APP_ROUTE_PATHS.creditNoteDetail, entity: 'credit_note' },
  { path: APP_ROUTE_PATHS.salesOrderDetail, entity: 'sales_order', reservedSegments: RESERVED_SALES_ORDER_DETAIL_SEGMENTS },
]

export function parseGlobalSearchRecordRef(
  pathname: string,
  focusedListRowId?: string | null,
): GlobalSearchRecordRef | null {
  if (focusedListRowId && matchPath({ path: APP_ROUTE_PATHS.workshopEstimates, end: true }, pathname)) {
    return { entity: 'estimate', id: focusedListRowId }
  }

  if (focusedListRowId && matchPath({ path: APP_ROUTE_PATHS.salesOrders, end: true }, pathname)) {
    return { entity: 'sales_order', id: focusedListRowId }
  }

  if (matchPath({ path: APP_ROUTE_PATHS.workshopLoanerVehicles, end: true }, pathname)) {
    return { entity: 'loaner_vehicle', id: focusedListRowId ?? '' }
  }

  for (const route of DETAIL_ROUTE_ENTITIES) {
    const id = matchPath({ path: route.path, end: true }, pathname)?.params.id
    if (id && !route.reservedSegments?.has(id)) {
      return { entity: route.entity, id }
    }
  }

  return null
}
