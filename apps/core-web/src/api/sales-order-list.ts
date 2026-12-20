import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { formatDate } from '@/lib/format'
import { useCursorList, type CursorListQueryParams } from './cursor-list'
import { useOffsetLatchPage } from './cursor-recovery'
import { resolveListSearch } from './data-table-query'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import { salesOrderKeys, useSalesOrders } from './sales-orders'
import type { SalesOrder } from './types'

const CURSOR_SORT_FIELDS = new Set(['order_number', 'createdAt'])
/** Status and the existing order-number search fallback. Any other filter keeps offset pages. */
const CURSOR_FILTER_FIELDS = new Set(['status', 'order_number'])
const SEARCH_FALLBACK_FIELDS = ['order_number']

const NO_ORDERS: SalesOrder[] = []

/** Cursor mode is only the default order, order number or date, with no filter beyond status and the search fallback. */
export function isSalesOrderCursorEligible(query: DataTableQueryParams): boolean {
  const sortOk = query.sortField === undefined || CURSOR_SORT_FIELDS.has(query.sortField)
  return sortOk && query.filters.every((filter) => CURSOR_FILTER_FIELDS.has(filter.field))
}

export function salesOrderFilters(query: DataTableQueryParams) {
  return {
    search: resolveListSearch(query, SEARCH_FALLBACK_FIELDS),
    status: query.filters.find((filter) => filter.field === 'status')?.value,
  }
}

function salesOrderEpisodeKey(query: DataTableQueryParams) {
  const filters = salesOrderFilters(query)
  return JSON.stringify({
    search: filters.search ?? '',
    status: filters.status ?? '',
    sortField: query.sortField ?? '',
    sortDirection: query.sortDirection ?? '',
  })
}

function cursorParams(query: DataTableQueryParams): CursorListQueryParams {
  const filters = salesOrderFilters(query)
  return {
    search: filters.search,
    status: filters.status,
    sortField: query.sortField,
    sortDirection: query.sortDirection,
  }
}

/** Date, then the plate, else make and model. A missing vehicle is the date alone. */
export function salesOrderMobileDetail(order: SalesOrder): string {
  const date = formatDate(order.createdAt)
  const plate = order.vehicle?.plate?.trim()
  if (plate) return `${date} · ${plate}`
  const makeModel = [order.vehicle?.make, order.vehicle?.model].filter((part) => part?.trim()).join(' ')
  return makeModel ? `${date} · ${makeModel}` : date
}

function useSalesOrderCursorList(query: DataTableQueryParams, enabled: boolean) {
  const filters = salesOrderFilters(query)
  const params = cursorParams(query)
  return useCursorList<SalesOrder>({
    enabled,
    path: '/api/sales-orders',
    countPath: '/api/sales-orders/capped-count',
    semanticEpisodeKey: salesOrderEpisodeKey(query),
    listKey: salesOrderKeys.cursorList(params),
    countKey: salesOrderKeys.cappedCount(filters),
    params,
    countParams: filters,
  })
}

/**
 * Rows and `<DataTable>` props of the sales order list. No sort, order number or date scrolls without pages
 * (blocks of 50, cap 2,000, "1.000+" only when the count is capped). Customer, status, amount and any other
 * sort or filter keep offset pages. Only the active mode requests.
 */
export function useSalesOrderListState(query: DataTableQueryParams) {
  const sortEligible = isSalesOrderCursorEligible(query)
  const cursorList = useSalesOrderCursorList(query, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = salesOrderEpisodeKey(query)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, query.page)
  const scope = useOffsetScopeGate(salesOrderKeys.lists())
  const offsetList = useSalesOrders(
    { ...query, page: offset.page },
    {
      enabled: !infiniteMode && scope.enabled,
      offsetEpisodeKey: episodeKey,
      fresh: offset.handoffPending,
      scopeDigest: scope.digest,
    },
  )
  if (infiniteMode) {
    return { orders: cursorList.rows, isError: cursorList.tableProps.isError, dataUpdatedAt: cursorList.dataUpdatedAt, tableProps: cursorList.tableProps }
  }
  const pageCount = offsetList.data?.meta.pageCount ?? 1
  return {
    orders: scope.hidden ? NO_ORDERS : (offsetList.data?.data ?? NO_ORDERS),
    isError: offsetList.isError,
    dataUpdatedAt: offsetList.dataUpdatedAt,
    tableProps: {
      ...scopedOffsetTableProps(offsetList, scope, pageCount),
      isFetching: offsetList.isFetching,
      isPlaceholderData: offsetList.isPlaceholderData,
      hasUsableData: offsetList.data !== undefined,
    },
  }
}
