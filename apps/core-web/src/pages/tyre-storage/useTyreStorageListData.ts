import { useMemo } from 'react'

import type { TyreSet } from '@/api/tyre-storage'
import { useLocations } from '@/api/locations'
import { useDueTyreSets } from '@/api/tyre-storage'
import { useTyreSetListState } from '@/api/tyre-storage-list'
import {
  buildTyreSetListParams,
  filterCustomerStorageLocations,
  tyreSetElsewhereParams,
  tyreStoragePageSizeOptions,
  type TyreStorageListFilterState,
} from '@/features/tyre-storage/tyre-storage-list-model'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import type { TyreStorageListViewMode } from '@/features/tyre-storage/tyre-storage-list-constants'

const NO_ROWS: TyreSet[] = []

function isUnsettled(tableProps: object): boolean {
  const { isError, isFetching } = tableProps as { isError?: boolean; isFetching?: boolean }
  return Boolean(isError || isFetching)
}

type ListDataInput = TyreStorageListFilterState & {
  viewMode: TyreStorageListViewMode
}

export function useTyreStorageListData(filters: ListDataInput, queryParams: DataTableQueryParams) {
  const listParams = useMemo(
    () => buildTyreSetListParams(filters, queryParams),
    [
      filters.condition,
      filters.customerId,
      filters.dueFrom,
      filters.dueTo,
      filters.fee,
      filters.locationId,
      filters.search,
      filters.season,
      filters.status,
      queryParams.page,
      queryParams.pageSize,
      queryParams.sortField,
      queryParams.sortDirection,
    ],
  )

  const { data: locations } = useLocations()
  const list = useTyreSetListState(filters.viewMode, listParams, queryParams)
  const { data: dueData, isLoading: dueLoading } = useDueTyreSets()

  const storageLocations = useMemo(
    () => filterCustomerStorageLocations(locations ?? []),
    [locations],
  )
  const isDue = filters.viewMode === 'due'
  const rows = isDue ? (dueData?.data ?? NO_ROWS) : list.rows
  const isLoading = isDue ? dueLoading : Boolean(list.tableProps.isLoading)
  const pageSizeOptions = tyreStoragePageSizeOptions(filters.viewMode)

  // Only a first page that answered with nothing: a later page can be empty although this site has matches, and a
  // pending or failed list says nothing.
  const searchedEmpty = !isDue && !isLoading && queryParams.page === 1 && rows.length === 0 && !isUnsettled(list.tableProps)

  return {
    elsewhereParams: searchedEmpty ? tyreSetElsewhereParams(listParams) : null,
    storageLocations,
    rows,
    isLoading,
    tableProps: isDue ? undefined : list.tableProps,
    pageSizeOptions,
    dueCount: dueData?.data.length ?? 0,
  }
}
