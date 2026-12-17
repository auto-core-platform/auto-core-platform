import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useScopeContextDigest } from '@/auth/use-scope-context-digest'
import { useCursorList, type CappedListCount } from './cursor-list'
import { fetchCursorListCount } from './cursor-list-fetch'
import { useOffsetLatchPage } from './cursor-recovery'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import { resolveListSearch } from './data-table-query'
import { purchaseOrderKeys, usePurchaseOrders } from './purchase-orders'
import {
  PURCHASE_ORDER_STATUS_FILTERS,
  purchaseOrderApiStatus, purchaseOrderStatusFilter, withPurchaseOrderApiStatus,
} from './purchase-order-status-filter'
import type { PurchaseOrder } from './types'

/** Cursor sorts of the purchase order list (ADR-0035 §3): scalar columns of the row. Vendor, status and value (computed) stay offset. */
const CURSOR_SORT_FIELDS = new Set(['createdAt', 'order_number'])

const NO_ORDERS: PurchaseOrder[] = []

/** Cursor mode is only the default order or a scalar column sort; any other sort keeps offset pages. */
export function isPurchaseOrderCursorEligible(query: DataTableQueryParams): boolean {
  return query.sortField === undefined || CURSOR_SORT_FIELDS.has(query.sortField)
}

function purchaseOrderFilters(query: DataTableQueryParams) {
  return {
    search: resolveListSearch(query, ['order_number']) || undefined,
    status: purchaseOrderApiStatus(purchaseOrderStatusFilter(query)),
  }
}

function purchaseOrderEpisodeKey(query: DataTableQueryParams) {
  const filters = purchaseOrderFilters(query)
  return JSON.stringify({
    search: filters.search ?? '',
    status: filters.status ?? '',
    sortField: query.sortField ?? '',
    sortDirection: query.sortDirection ?? '',
  })
}

function usePurchaseOrderCursorList(query: DataTableQueryParams, enabled: boolean) {
  const filters = purchaseOrderFilters(query)
  const params = { ...filters, sortField: query.sortField, sortDirection: query.sortDirection }
  return useCursorList<PurchaseOrder>({
    enabled,
    path: '/api/purchase-orders',
    countPath: '/api/purchase-orders/capped-count',
    semanticEpisodeKey: purchaseOrderEpisodeKey(query),
    listKey: purchaseOrderKeys.cursorList(params),
    countKey: purchaseOrderKeys.cappedCount(filters),
    params,
    countParams: filters,
  })
}

/**
 * Rows and `<DataTable>` props of the purchase order list. No sort, date or order number scrolls without pages
 * (blocks of 50, cap 2,000, "1.000+" only when the count is capped); vendor, status and value sorts keep offset pages.
 * Only the active mode requests.
 */
export function usePurchaseOrderListState(query: DataTableQueryParams) {
  const sortEligible = isPurchaseOrderCursorEligible(query)
  const cursorList = usePurchaseOrderCursorList(query, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = purchaseOrderEpisodeKey(query)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, query.page)
  const scope = useOffsetScopeGate(purchaseOrderKeys.lists())
  const offsetList = usePurchaseOrders(
    { ...withPurchaseOrderApiStatus(query), page: offset.page },
    {
      enabled: !infiniteMode && scope.enabled,
      offsetEpisodeKey: episodeKey,
      fresh: offset.handoffPending,
      scopeDigest: scope.digest,
    },
  )
  if (infiniteMode) {
    return {
      orders: cursorList.rows,
      dataUpdatedAt: cursorList.dataUpdatedAt,
      tableProps: cursorList.tableProps,
    }
  }
  const data = offsetList.data
  const pageCount = data?.meta.pageCount ?? 1
  return {
    orders: scope.hidden ? NO_ORDERS : (data?.data ?? NO_ORDERS),
    dataUpdatedAt: offsetList.dataUpdatedAt,
    tableProps: {
      ...scopedOffsetTableProps(offsetList, scope, pageCount),
      isFetching: offsetList.isFetching,
      isPlaceholderData: offsetList.isPlaceholderData,
      hasUsableData: data !== undefined,
    },
  }
}

/**
 * Match count per status chip. Same scope-bound capped count as the list (tenant and site), so number and filtered
 * list agree; a count that is unavailable shows no number.
 */
export function usePurchaseOrderStatusCounts(): Partial<Record<string, number>> {
  const digest = useScopeContextDigest()
  const results = useQueries({
    queries: PURCHASE_ORDER_STATUS_FILTERS.map((chip) => ({
      queryKey: purchaseOrderKeys.statusCount(digest, chip),
      enabled: digest !== undefined,
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        const status = purchaseOrderApiStatus(chip)
        return fetchCursorListCount<CappedListCount>(
          `/api/purchase-orders/capped-count${status ? `?status=${status}` : ''}`,
          signal,
          { expectedScopeDigest: digest },
        )
      },
    })),
  })
  const counts: Partial<Record<string, number>> = {}
  PURCHASE_ORDER_STATUS_FILTERS.forEach((chip, index) => {
    const count = results[index]?.data?.count
    if (count !== undefined) counts[chip] = count
  })
  return counts
}

/**
 * AUT-2585: matches of the active search in other statuses, only while the status chip is not "all" and the list is
 * empty. The count never changes the filter; the user resets it from the hint.
 */
export function usePurchaseOrderOtherStatusMatches(query: DataTableQueryParams, listEmpty: boolean): number {
  const digest = useScopeContextDigest()
  const search = purchaseOrderFilters(query).search
  const enabled = listEmpty && Boolean(search) && purchaseOrderStatusFilter(query) !== 'ALL' && digest !== undefined
  const result = useQuery({
    queryKey: purchaseOrderKeys.cappedCount({ search }),
    enabled,
    queryFn: ({ signal }) =>
      fetchCursorListCount<CappedListCount>(
        `/api/purchase-orders/capped-count?search=${encodeURIComponent(search ?? '')}`,
        signal,
        { expectedScopeDigest: digest },
      ),
  })
  return enabled ? (result.data?.count ?? 0) : 0
}
