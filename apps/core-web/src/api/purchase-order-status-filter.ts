import type { DataTableQueryParams, FilterParam } from '@/hooks/useDataTableQuery'

/** Chips of the purchase order status quick filter, in display order. `OPEN` (sent + partially received) is the default; `OVERDUE` is the open orders past their delivery day. */
export const PURCHASE_ORDER_STATUS_FILTERS = ['OPEN', 'OVERDUE', 'DRAFT', 'COMPLETED', 'CANCELLED', 'ALL'] as const

export type PurchaseOrderStatusFilter = (typeof PURCHASE_ORDER_STATUS_FILTERS)[number]

/** Column ids of the list whose API sort field differs; the list and its dashboard widget both send the API name. */
export const PURCHASE_ORDER_SORT_FIELD_MAP = { vendor: 'vendor.name' }

/** `status` value the list and the count endpoint expect for a chip; `undefined` is no status restriction. */
const API_STATUS: Record<PurchaseOrderStatusFilter, string | undefined> = {
  OPEN: 'in_transit',
  OVERDUE: 'OVERDUE',
  DRAFT: 'DRAFT',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  ALL: undefined,
}

/** The applied chip from `filter_status`; a missing or unknown value is the default `OPEN`. */
export function purchaseOrderStatusFilter(query: Pick<DataTableQueryParams, 'filters'>): PurchaseOrderStatusFilter {
  const value = query.filters.find((filter) => filter.field === 'status')?.value
  return PURCHASE_ORDER_STATUS_FILTERS.find((status) => status === value) ?? 'OPEN'
}

export function purchaseOrderApiStatus(filter: PurchaseOrderStatusFilter): string | undefined {
  return API_STATUS[filter]
}

/** Query with the status filter replaced by the API value, so the offset list requests what the chip shows. */
export function withPurchaseOrderApiStatus(query: DataTableQueryParams): DataTableQueryParams {
  const status = purchaseOrderApiStatus(purchaseOrderStatusFilter(query))
  const rest: FilterParam[] = query.filters.filter((filter) => filter.field !== 'status')
  return { ...query, filters: status ? [...rest, { field: 'status', value: status }] : rest }
}
