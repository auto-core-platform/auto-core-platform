import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { LIST_RETURN_GC_TIME_MS } from '@/lib/infinite-list-query'
import { useCursorList } from './cursor-list'
import { useOffsetLatchPage } from './cursor-recovery'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import { tyreStorageKeys, useTyreSets, type TyreSet, type TyreSetOffsetListParams } from './tyre-storage'

const NO_TYRE_SETS: TyreSet[] = []

/**
 * Cursor mode is only the default order of the full list (the cursor API sorts by updatedAt only); the due view
 * and any sort keep the offset list.
 */
export function isTyreSetCursorEligible(viewMode: 'all' | 'due', query: Pick<DataTableQueryParams, 'sortField'>): boolean {
  return viewMode === 'all' && query.sortField === undefined
}

function cursorFilters(filters: TyreSetOffsetListParams) {
  return {
    search: filters.search,
    season: filters.season,
    status: filters.status,
    customerId: filters.customerId,
    locationId: filters.locationId,
    dueFrom: filters.dueFrom,
    dueTo: filters.dueTo,
    feeOpen: filters.feeOpen,
    condition: filters.condition,
  }
}

function tyreSetEpisodeKey(filters: TyreSetOffsetListParams) {
  return JSON.stringify(cursorFilters(filters))
}

function useTyreSetCursorList(filters: TyreSetOffsetListParams, enabled: boolean) {
  const params = cursorFilters(filters)
  return useCursorList<TyreSet>({
    enabled,
    path: '/api/tyre-sets',
    countPath: '/api/tyre-sets/capped-count',
    semanticEpisodeKey: tyreSetEpisodeKey(filters),
    listKey: tyreStorageKeys.cursorList(params),
    countKey: tyreStorageKeys.cappedCount(params),
    params,
    countParams: params,
    gcTime: LIST_RETURN_GC_TIME_MS,
  })
}

/**
 * Rows and `<DataTable>` props of the tyre storage list. The default order scrolls without pages (blocks of 50,
 * cap 2,000, "1.000+" only when the count is capped); the due view and any sort keep offset pages. Only the active
 * mode requests.
 */
export function useTyreSetListState(
  viewMode: 'all' | 'due',
  filters: TyreSetOffsetListParams,
  query: Pick<DataTableQueryParams, 'sortField' | 'page' | 'pageSize'>,
) {
  const sortEligible = isTyreSetCursorEligible(viewMode, query)
  const cursorList = useTyreSetCursorList(filters, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = tyreSetEpisodeKey(filters)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, query.page)
  const scope = useOffsetScopeGate(tyreStorageKeys.lists())
  const offsetList = useTyreSets(
    { ...filters, pageSize: query.pageSize, page: offset.page },
    {
      enabled: !infiniteMode && scope.enabled,
      offsetEpisodeKey: episodeKey,
      fresh: offset.handoffPending,
      scopeDigest: scope.digest,
    },
  )
  if (infiniteMode) {
    return { rows: cursorList.rows, tableProps: cursorList.tableProps }
  }
  const data = offsetList.data
  const pageCount = data?.meta?.pageCount ?? 1
  return {
    rows: scope.hidden ? NO_TYRE_SETS : (data?.data ?? NO_TYRE_SETS),
    tableProps: {
      ...scopedOffsetTableProps(offsetList, scope, pageCount),
      isFetching: offsetList.isFetching,
      isPlaceholderData: offsetList.isPlaceholderData,
      hasUsableData: data !== undefined,
    },
  }
}
