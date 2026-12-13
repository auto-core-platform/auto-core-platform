import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useCursorList } from './cursor-list'
import { resolveListSearch } from './data-table-query'
import { inventoryCountKeys, type InventoryCount, type InventoryCountStatus } from './inventory-counts'

/** Status chips in display order; the applied one lives in the URL (`filter_status`). `COMPLETED` is "Zu buchen". */
export const INVENTORY_COUNT_STATUS_FILTERS = ['COMPLETED', 'DRAFT', 'OPEN', 'COUNTING', 'POSTED', 'CANCELLED'] as const satisfies readonly InventoryCountStatus[]

export function inventoryCountStatusFilter(query: Pick<DataTableQueryParams, 'filters'>): InventoryCountStatus | undefined {
  const value = query.filters.find((filter) => filter.field === 'status')?.value
  return INVENTORY_COUNT_STATUS_FILTERS.find((status) => status === value)
}

/** The Stichtag range from `filter_effectiveDate` (`from,to`, either side may be empty). */
export function inventoryCountDateRange(query: Pick<DataTableQueryParams, 'filters'>) {
  const value = query.filters.find((filter) => filter.field === 'effectiveDate')?.value ?? ''
  const [from, to] = value.split(',')
  return { effectiveFrom: from || undefined, effectiveTo: to || undefined }
}

/** Server filters of the list: search (number, description), status and Stichtag range. */
export function inventoryCountFilters(query: DataTableQueryParams) {
  return {
    search: resolveListSearch(query, ['countNumber'])?.trim() || undefined,
    status: inventoryCountStatusFilter(query),
    ...inventoryCountDateRange(query),
  }
}

/**
 * Rows and `<DataTable>` props of the stocktake list. Scrolls without pages (blocks of 50, cap 2,000, "1.000+"
 * only when the count is capped); search, status and Stichtag are applied by the server, so every stocktake of the
 * site is reachable.
 */
export function useInventoryCountListState(query: DataTableQueryParams) {
  const filters = inventoryCountFilters(query)
  const list = useCursorList<InventoryCount>({
    enabled: true,
    path: '/api/inventory-counts',
    countPath: '/api/inventory-counts/capped-count',
    semanticEpisodeKey: JSON.stringify(filters),
    listKey: inventoryCountKeys.cursorList(filters),
    countKey: inventoryCountKeys.cappedCount(filters),
    params: filters,
    countParams: filters,
  })
  return { rows: list.rows, tableProps: list.tableProps }
}
