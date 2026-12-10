import { useCallback } from 'react'
import type { VehicleStockReportTab } from '@/features/actions/vehicle-stock-reports-actions'
import type { VehicleStockReportsUrlPatch, VehicleStockReportsUrlState } from './use-vehicle-stock-reports-url-state'
import { formatReportSort, nextReportSort, parseReportSort, type ReportSortDirection } from './vehicle-stock-report-sort'

/** Sort and search of the reports live in the URL (`?sort=cost_basis:desc&q=W-123`) so a view can be shared and survives a reload. */
export function useReportSortSearch(
  tab: VehicleStockReportTab,
  urlState: Pick<VehicleStockReportsUrlState, 'sort' | 'q'>,
  update: (patch: VehicleStockReportsUrlPatch) => void,
) {
  const sort = parseReportSort(urlState.sort || null, tab)
  const searchTerm = urlState.q

  const changeSearch = useCallback((next: string) => update({ q: next.trim(), page: 1 }), [update])

  return {
    sort,
    searchTerm,
    searching: tab === 'age' && searchTerm !== '',
    sortQuery: { sort: formatReportSort(sort) },
    searchQuery: { q: searchTerm || undefined },
    onSort: (field: string) => update({ sort: formatReportSort(nextReportSort(sort, field)) ?? '', page: 1 }),
    changeSearch,
    setSort: (field: string, direction?: ReportSortDirection) => update({ sort: formatReportSort(direction ? { field, direction } : undefined) ?? '', page: 1 }),
  }
}
