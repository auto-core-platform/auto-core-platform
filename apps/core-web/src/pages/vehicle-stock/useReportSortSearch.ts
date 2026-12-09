import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { VehicleStockReportTab } from '@/features/actions/vehicle-stock-reports-actions'
import { formatReportSort, nextReportSort, parseReportSort, type ReportSortDirection } from './vehicle-stock-report-sort'

/** Sort and search of the reports live in the URL (`?sort=cost_basis:desc&q=W-123`) so a view can be shared and survives a reload. */
export function useReportSortSearch(tab: VehicleStockReportTab, setPage: (page: number) => void) {
  const [searchParams, setSearchParams] = useSearchParams()
  const sort = parseReportSort(searchParams.get('sort'), tab)
  const resetPage = useCallback(() => setPage(1), [setPage])
  const searchTerm = searchParams.get('q') ?? ''

  const setParam = useCallback((key: 'sort' | 'q', value: string | undefined) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true })
    resetPage()
  }, [setSearchParams, resetPage])

  return {
    sort,
    searchTerm,
    searching: tab === 'age' && searchTerm !== '',
    sortQuery: { sort: formatReportSort(sort) },
    searchQuery: { q: searchTerm || undefined },
    onSort: (field: string) => setParam('sort', formatReportSort(nextReportSort(sort, field))),
    changeSearch: useCallback((next: string) => setParam('q', next.trim() || undefined), [setParam]),
    setSort: (field: string, direction?: ReportSortDirection) => setParam('sort', formatReportSort(direction ? { field, direction } : undefined)),
    clearSort: () => setParam('sort', undefined),
  }
}
