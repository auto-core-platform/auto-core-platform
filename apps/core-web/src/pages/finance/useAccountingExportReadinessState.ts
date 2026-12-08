import { useState, type Dispatch, type SetStateAction } from 'react'
import {
  useAccountingExportReadiness,
  type AccountingExportReadinessParams,
  type AccountingExportReadinessSortField,
} from '@/api/useAccountingExportReadiness'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { applyPeriodPatch, isReversedPeriod, type ExportPeriod } from './accounting-export-period'
import { useReadinessUrlFilters } from './useReadinessUrlFilters'

const SORT_FIELDS: readonly AccountingExportReadinessSortField[] = ['number', 'kind', 'date', 'site', 'status', 'party', 'gross']

const toSortField = (value: string | undefined) => SORT_FIELDS.find((field) => field === value)

const MAX_SEARCH_LENGTH = 200
const MAX_PAGE_SIZE = 100

const toSortDirection = (value: string | undefined) => (value === 'desc' || value === 'asc' ? value : undefined)

/** Filters, paging and the readiness query of the accounting export readiness page. */
export function useAccountingExportReadinessState() {
  const { setSelectedEntityId, setPeriod, setReason, setDocumentKind, legalEntitiesQuery, ...urlFilters } =
    useReadinessUrlFilters()
  const { legalEntities, legalEntityId, period, reason, documentKind } = urlFilters
  const periodReversed = isReversedPeriod(period)
  // A reversed period is never sent: the query keeps the last valid one, so the list stays visible.
  const [lastValidPeriod, setLastValidPeriod] = useState<ExportPeriod | null>(periodReversed ? null : period)
  const queryPeriod = periodReversed ? lastValidPeriod : period
  const changePeriod = (patch: Partial<ExportPeriod>) => {
    const next = applyPeriodPatch(period, patch)
    setPeriod(next)
    if (!isReversedPeriod(next)) setLastValidPeriod(next)
  }

  const { queryParams, setPagination, setGlobalFilter, ...tableState } = useDataTableQuery({
    defaultPageSize: 25,
    initialSorting: [{ id: 'date', desc: false }],
  })

  const resetToFirstPage = () =>
    setPagination((current) => (current.pageIndex === 0 ? current : { ...current, pageIndex: 0 }))

  const changeSearch: Dispatch<SetStateAction<string>> = (value) => {
    setGlobalFilter(value)
    resetToFirstPage()
  }

  const filters: AccountingExportReadinessParams | null = legalEntityId && queryPeriod
      ? {
          legalEntityId,
          dateFrom: queryPeriod.dateFrom,
          dateTo: queryPeriod.dateTo,
          reason: reason || undefined,
          documentKind: documentKind || undefined,
          search: (queryParams.search ?? '').slice(0, MAX_SEARCH_LENGTH) || undefined,
          sortField: toSortField(queryParams.sortField),
          sortDirection: toSortDirection(queryParams.sortDirection),
          page: Math.max(1, Math.trunc(queryParams.page)),
          limit: Math.min(Math.max(1, Math.trunc(queryParams.pageSize)), MAX_PAGE_SIZE),
        }
      : null
  const readiness = useAccountingExportReadiness(filters)

  return {
    legalEntities,
    legalEntitiesError: legalEntitiesQuery.error,
    isLoadingLegalEntities: legalEntitiesQuery.isLoading,
    refetchLegalEntities: legalEntitiesQuery.refetch,
    legalEntityId,
    setSelectedEntityId,
    period,
    changePeriod,
    periodReversed,
    reason,
    setReason,
    documentKind,
    setDocumentKind,
    resetToFirstPage,
    changeSearch,
    setPagination,
    tableState,
    readiness,
    filters,
  }
}
