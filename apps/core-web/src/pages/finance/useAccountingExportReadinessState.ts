import { useState, type Dispatch, type SetStateAction } from 'react'
import {
  useAccountingExportReadiness,
  type AccountingExportReadinessParams,
  type AccountingExportReadinessSortField,
} from '@/api/useAccountingExportReadiness'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { applyPeriodPatch, fallbackQueryPeriod, isReversedPeriod, type ExportPeriod } from './accounting-export-period'
import { useLastKnownByKey } from '@/hooks/useLastKnownByKey'
import { useReadinessUrlFilters } from './useReadinessUrlFilters'

const SORT_FIELDS: readonly AccountingExportReadinessSortField[] = ['number', 'kind', 'date', 'site', 'status', 'party', 'gross']

const toSortField = (value: string | undefined) => SORT_FIELDS.find((field) => field === value)

const MAX_SEARCH_LENGTH = 200
const MAX_PAGE_SIZE = 100

const toSortDirection = (value: string | undefined) => (value === 'desc' || value === 'asc' ? value : undefined)

/** Filters, paging and the readiness query of the accounting export readiness page. */
export function useAccountingExportReadinessState() {
  const {
    setSelectedEntityId,
    setPeriod,
    setReason,
    setDocumentKind,
    setExportStatus,
    clearListFilters,
    showStatus,
    legalEntitiesQuery,
    ...urlFilters
  } = useReadinessUrlFilters()
  const { legalEntities, legalEntityId, period, status, reason, documentKind, exportStatus } = urlFilters
  const periodReversed = isReversedPeriod(period)
  // A reversed period is never sent: the query keeps the last valid one, so the list stays visible.
  // A reversed period from the URL (reload, back, shared link) starts from Von up to its month end.
  const [lastValidPeriod, setLastValidPeriod] = useState<ExportPeriod>(() => fallbackQueryPeriod(period))
  const queryPeriod = periodReversed ? lastValidPeriod : period
  const changePeriod = (patch: Partial<ExportPeriod>) => {
    const next = applyPeriodPatch(period, patch)
    setPeriod(next)
    // A cleared field keeps its last date in the URL, so only the effective, complete period counts as valid.
    const effective = { dateFrom: next.dateFrom || period.dateFrom, dateTo: next.dateTo || period.dateTo }
    if (!isReversedPeriod(effective)) setLastValidPeriod(effective)
  }

  const { queryParams, setPagination, setGlobalFilter, ...tableState } = useDataTableQuery({
    defaultPageSize: 25,
    // Blocked documents first; equal statuses stay in date order.
    initialSorting: [{ id: 'status', desc: false }],
  })

  const resetToFirstPage = () =>
    setPagination((current) => (current.pageIndex === 0 ? current : { ...current, pageIndex: 0 }))

  const changeSearch: Dispatch<SetStateAction<string>> = (value) => {
    setGlobalFilter(value)
    resetToFirstPage()
  }

  const filters: AccountingExportReadinessParams | null = legalEntityId
      ? {
          legalEntityId,
          dateFrom: queryPeriod.dateFrom,
          dateTo: queryPeriod.dateTo,
          status: status || undefined,
          reason: reason || undefined,
          documentKind: documentKind || undefined,
          exportStatus: exportStatus || undefined,
          search: (queryParams.search ?? '').slice(0, MAX_SEARCH_LENGTH) || undefined,
          sortField: toSortField(queryParams.sortField),
          sortDirection: toSortDirection(queryParams.sortDirection),
          page: Math.max(1, Math.trunc(queryParams.page)),
          limit: Math.min(Math.max(1, Math.trunc(queryParams.pageSize)), MAX_PAGE_SIZE),
        }
      : null
  const readiness = useAccountingExportReadiness(filters)

  // The readiness query has no data while a period loads or after an error, but the quick picks still need the fiscal year start.
  const fiscalYearStartMonth = useLastKnownByKey(legalEntityId, readiness.data?.fiscalYearStartMonth)

  return {
    fiscalYearStartMonth,
    legalEntities,
    legalEntitiesError: legalEntitiesQuery.error,
    isLoadingLegalEntities: legalEntitiesQuery.isLoading,
    refetchLegalEntities: legalEntitiesQuery.refetch,
    legalEntityId,
    setSelectedEntityId,
    period,
    changePeriod,
    periodReversed,
    status,
    showStatus,
    reason,
    setReason,
    clearListFilters,
    documentKind,
    setDocumentKind,
    exportStatus,
    setExportStatus,
    resetToFirstPage,
    changeSearch,
    setPagination,
    tableState,
    readiness,
    filters,
  }
}
