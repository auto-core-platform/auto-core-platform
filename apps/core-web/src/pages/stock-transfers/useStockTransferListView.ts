import { useMemo } from 'react'

import { useAuthSession } from '@/api/auth-session'
import type { StockTransfer } from '@/api/stock-transfers'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { filterAndSortTransfers, hasStepForSite, isTodoFilterActive, listStatusFilterValue } from './stock-transfer-list-filters'

/** Rows after status/todo filter, search and sort, plus what the filter bar needs for the active site. */
export function useStockTransferListView(data: StockTransfer[], queryParams: DataTableQueryParams) {
  const { data: session } = useAuthSession()
  const activeSiteId = session?.activeSiteId ?? null
  const { filters, search, sortField, sortDirection } = queryParams
  const rows = useMemo(
    () => filterAndSortTransfers(data, { filters, search, sortField, sortDirection }, activeSiteId),
    [activeSiteId, data, filters, search, sortDirection, sortField],
  )
  const todoCount = useMemo(() => data.filter((row) => hasStepForSite(row, activeSiteId)).length, [data, activeSiteId])
  return {
    rows,
    filterBar: {
      statusFilter: listStatusFilterValue(filters.map((filter) => ({ id: filter.field, value: filter.value }))),
      todoActive: isTodoFilterActive(filters),
      todoCount,
      hasActiveSite: activeSiteId !== null,
    },
  }
}
