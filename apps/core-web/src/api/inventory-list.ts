import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { inventoryKeys, isInventoryCursorSort, useInventory, useInventoryCursorList } from './inventory'
import { useOffsetLatchPage } from './cursor-recovery'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'

/** Must build the same string as `inventoryCursorEpisodeKey`, or the offset handoff never ends: same field order. */
function inventoryOffsetEpisodeKey(listParams: {
  search?: string
  location?: string
  brand?: string
  includeInactive?: 'true'
  belowMin?: string
  sortField?: string
  sortDirection?: string
}) {
  return JSON.stringify({
    search: listParams.search ?? '',
    location: listParams.location ?? '',
    brand: listParams.brand ?? '',
    includeInactive: listParams.includeInactive ?? '',
    belowMin: listParams.belowMin ?? '',
    sortField: listParams.sortField ?? '',
    sortDirection: listParams.sortDirection ?? '',
  })
}

/**
 * Rows and `<DataTable>` props of the parts list: cursor-supported sorts scroll without pages (cap 2,000 rows),
 * any other sort stays on offset paging. Only the query of the active mode runs.
 */
export function useInventoryListState(queryParams: DataTableQueryParams, filters: { search?: string; location?: string; brand?: string; includeInactive?: 'true' }) {
  // AUT-3142: "below minimum stock" is a switch of the table's column filters.
  const belowMin = queryParams.filters.some((filter) => filter.field === 'belowMin') ? ({ belowMin: 'true' } as const) : {}
  const listParams = { ...filters, ...belowMin, sortField: queryParams.sortField, sortDirection: queryParams.sortDirection }
  const sortEligible = isInventoryCursorSort(queryParams.sortField)
  const cursorList = useInventoryCursorList(listParams, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = inventoryOffsetEpisodeKey(listParams)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, queryParams.page)
  const scope = useOffsetScopeGate([...inventoryKeys.all, 'list'])
  const offsetList = useInventory(
    { page: offset.page, pageSize: queryParams.pageSize, ...listParams },
    {
      enabled: !infiniteMode && scope.enabled,
      offsetEpisodeKey: episodeKey,
      fresh: offset.handoffPending,
      scopeDigest: scope.digest,
    },
  )
  if (infiniteMode) {
    return { rows: cursorList.rows, dataUpdatedAt: cursorList.dataUpdatedAt, episodeKey, tableProps: cursorList.tableProps }
  }
  return {
    rows: scope.hidden ? [] : (offsetList.data?.data ?? []),
    dataUpdatedAt: offsetList.dataUpdatedAt,
    episodeKey,
    tableProps: scopedOffsetTableProps(offsetList, scope, offsetList.data?.meta.pageCount ?? 1),
  }
}
