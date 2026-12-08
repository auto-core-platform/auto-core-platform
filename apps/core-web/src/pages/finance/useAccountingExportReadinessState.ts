import type { Dispatch, SetStateAction } from 'react'
import {
  useAccountingExportReadiness,
  type AccountingExportReadinessParams,
  type AccountingExportReadinessSortField,
} from '@/api/useAccountingExportReadiness'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { useLastKnownByKey } from '@/hooks/useLastKnownByKey'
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

  const filters: AccountingExportReadinessParams | null = legalEntityId
      ? {
          legalEntityId,
          dateFrom: period.dateFrom,
          dateTo: period.dateTo,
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
    setPeriod,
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
