import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { LIST_RETURN_GC_TIME_MS } from '@/lib/infinite-list-query'
import { useScopeContextDigest, useScopeContextReady } from '@/auth/use-scope-context-digest'
import { useCursorList, type CappedListCount } from './cursor-list'
import { fetchCursorListCount } from './cursor-list-fetch'
import {
  allViewWorkshopOrderQuery,
  resolveWorkshopOrderDays,
  resolveWorkshopOrderQuickFilter,
  WORKSHOP_ORDER_EXACT_FILTER_MAP,
  type WorkshopOrderQuickFilter,
} from './workshop-order-filters'
import { useOffsetLatchPage } from './cursor-recovery'
import { resolveListSearch } from './data-table-query'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import type { WorkshopOrder } from './types'
import {
  fetchAllWorkshopOrders,
  normalizeOrder,
  useWorkshopOrders,
  WORKSHOP_ORDER_SEARCH_FILTER_FIELDS,
  workshopKeys,
  type RawWorkshopOrder,
} from './workshop'

/**
 * The opened-at column ("openedAt") and `createdAt` sort by `createdAt`, the only cursor sort of the order API
 * (ADR-0035 §3). Order number, status, customer and vehicle keep offset pages.
 */
const CURSOR_SORT_FIELDS: Record<string, string> = { openedAt: 'createdAt', createdAt: 'createdAt' }

/** AUT-4024: the API rejects longer search text (`MAX_WORKSHOP_ORDER_SEARCH_LENGTH`), so a long paste is cut. */
const MAX_SEARCH_LENGTH = 100

function capSearch(queryParams: DataTableQueryParams): DataTableQueryParams {
  return { ...queryParams, search: queryParams.search?.slice(0, MAX_SEARCH_LENGTH) }
}

/** Stable empty rows: a fresh array per render would make the retained-rows hook of the page re-render forever. */
const NO_ORDERS: WorkshopOrder[] = []

function isWorkshopOrderCursorSort(sortField?: string): boolean {
  return sortField === undefined || Object.hasOwn(CURSOR_SORT_FIELDS, sortField)
}

/** Search and customer filter exactly as the offset request sends them; `page` / `pageSize` never reach the cursor API. */
function workshopOrderListFilters(queryParams: DataTableQueryParams) {
  const valueOf = (field: string) => queryParams.filters.find((filter) => filter.field === field)?.value
  const search = resolveListSearch(queryParams, WORKSHOP_ORDER_SEARCH_FILTER_FIELDS)?.slice(0, MAX_SEARCH_LENGTH)
  return {
    search,
    matchExactNumber: search ? 'true' : undefined,
    customerId: valueOf('customer_id'),
    statuses: valueOf('statuses'),
    estimateStates: valueOf('estimate_state'),
    mechanicIds: valueOf('mechanicId'),
    scheduledFrom: valueOf('scheduled_from'),
    scheduledBefore: valueOf('scheduled_before'),
    workshopDay: valueOf('workshop_day'),
    pickupFrom: valueOf('pickup_from'),
    pickupBefore: valueOf('pickup_before'),
    waitingTasks: valueOf('waiting_tasks'),
    readyForPickup: valueOf('pickup_ready'),
    includeDue: valueOf('include_due'),
  }
}

/** AUT-4021: the offset request reads its parameters from the filters, so a search adds the exact-number match there. */
function withExactNumberMatch(queryParams: DataTableQueryParams): DataTableQueryParams {
  const { matchExactNumber } = workshopOrderListFilters(queryParams)
  if (!matchExactNumber) return queryParams
  return { ...queryParams, filters: [...queryParams.filters, { field: 'match_exact_number', value: matchExactNumber }] }
}

function workshopOrderEpisodeKey(queryParams: DataTableQueryParams) {
  const filters = Object.fromEntries(Object.entries(workshopOrderListFilters(queryParams)).map(([key, value]) => [key, value ?? '']))
  return JSON.stringify({ ...filters, sortField: queryParams.sortField ?? '', sortDirection: queryParams.sortDirection ?? '' })
}

function useWorkshopOrderCursorList(queryParams: DataTableQueryParams, enabled: boolean) {
  const filters = workshopOrderListFilters(queryParams)
  const sortField = queryParams.sortField ? CURSOR_SORT_FIELDS[queryParams.sortField] : undefined
  const params = { ...filters, sortField, sortDirection: queryParams.sortDirection }
  const cursorList = useCursorList<RawWorkshopOrder>({
    enabled,
    path: '/api/workshop/orders',
    countPath: '/api/workshop/orders/capped-count',
    semanticEpisodeKey: workshopOrderEpisodeKey(queryParams),
    listKey: workshopKeys.orderCursorList(params),
    countKey: workshopKeys.orderCappedCount(filters),
    params,
    countParams: filters,
    gcTime: LIST_RETURN_GC_TIME_MS,
  })
  const rows = useMemo(() => cursorList.rows.map(normalizeOrder), [cursorList.rows])
  return { ...cursorList, rows }
}

/**
 * AUT-4021: how many orders the "all" view holds for the current search; asked only while a narrowed view has
 * loaded empty. Undefined while loading or when the request fails: the list then keeps its plain empty state.
 */
export function useWorkshopOrderAllViewCount(
  rawQueryParams: DataTableQueryParams,
  view: WorkshopOrderQuickFilter | undefined,
  list: { orders: WorkshopOrder[] | undefined; tableProps: { isFetching: boolean } },
) {
  const enabled = view !== 'all' && list.orders?.length === 0 && !list.tableProps.isFetching
  const filters = workshopOrderListFilters(allViewWorkshopOrderQuery(rawQueryParams))
  const digest = useScopeContextDigest()
  const ready = useScopeContextReady()
  const search = new URLSearchParams(
    Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString()
  const { data } = useQuery({
    queryKey: workshopKeys.orderAllViewCount(search, digest),
    enabled: enabled && ready,
    queryFn: ({ signal }) =>
      fetchCursorListCount<CappedListCount>(`/api/workshop/orders/capped-count?${search}`, signal, {
        expectedScopeDigest: digest,
      }),
  })
  return enabled ? data : undefined
}

/**
 * Rows and `<DataTable>` props of the workshop order list: no sort or the opened-at sort scrolls without pages
 * (blocks of 50, cap 2,000 rows, "1.000+" only when the count is capped); every other sort, and the unsupported-sort
 * latch, keeps offset pages. Only the query of the active mode runs. `orders` stays undefined until the offset list
 * has loaded.
 */
export function useWorkshopOrderListState(rawQueryParams: DataTableQueryParams) {
  const queryParams = useMemo(
    () => withExactNumberMatch(capSearch(resolveWorkshopOrderDays(resolveWorkshopOrderQuickFilter(rawQueryParams)))),
    [rawQueryParams],
  )
  const sortEligible = isWorkshopOrderCursorSort(queryParams.sortField)
  const cursorList = useWorkshopOrderCursorList(queryParams, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = workshopOrderEpisodeKey(queryParams)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, queryParams.page)
  const scope = useOffsetScopeGate(workshopKeys.orders())
  const offsetList = useWorkshopOrders(
    { ...queryParams, page: offset.page },
    {
      enabled: !infiniteMode && scope.enabled,
      offsetEpisodeKey: episodeKey,
      fresh: offset.handoffPending,
      scopeDigest: scope.digest,
      exactFilterMap: WORKSHOP_ORDER_EXACT_FILTER_MAP,
      gcTime: LIST_RETURN_GC_TIME_MS,
    },
  )
  if (infiniteMode) {
    return {
      infinite: true,
      orders: cursorList.rows,
      isError: cursorList.tableProps.isError,
      dataUpdatedAt: cursorList.dataUpdatedAt,
      tableProps: cursorList.tableProps,
    }
  }
  const offsetMeta = offsetList.isPlaceholderData || scope.hidden ? undefined : offsetList.data?.meta
  return {
    infinite: false,
    orders: scope.hidden ? NO_ORDERS : offsetList.data?.data,
    isError: offsetList.isError,
    dataUpdatedAt: offsetList.dataUpdatedAt,
    // Without this the CSV button of a sorted list only holds the shown page (AUT-4023).
    exportAllOrders: scope.hidden
      ? undefined
      : (cap: number) =>
          fetchAllWorkshopOrders(queryParams, { cap, scopeDigest: scope.digest, exactFilterMap: WORKSHOP_ORDER_EXACT_FILTER_MAP }),
    tableProps: {
      resultCount: offsetMeta?.total,
      ...scopedOffsetTableProps(offsetList, scope, offsetList.data?.meta?.pageCount ?? 1),
      isFetching: offsetList.isFetching,
      isPlaceholderData: offsetList.isPlaceholderData,
      hasUsableData: offsetList.data !== undefined,
    },
  }
}
