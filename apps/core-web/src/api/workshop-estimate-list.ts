import { useMemo } from 'react'

import { toEstimateListRow, type EstimateListRow } from '@/features/actions/estimate-row-actions'
import { estimateVersionStatusLabel } from '@/features/workshop/workshop-estimate-decision'
import { toEstimateApiFilters, type EstimateListView } from '@/features/workshop/workshop-estimate-list-filters'
import { filterEstimateRows, sortEstimateRows } from '@/features/workshop/workshop-estimate-list-rows'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useCursorList } from './cursor-list'
import {
  useWorkshopEstimateList,
  workshopEstimateKeys,
  type WorkshopEstimateListRow,
} from './workshop-estimates'

/**
 * Only `sent_at` (and default) is a cursor sort on `WorkshopEstimateVersion` (ADR-0035 §3).
 * Relation and computed sorts (`estimate_number`, `order_number`, `customer_name`, `vehicle_plate`,
 * `status`, `valid_until`, `total_gross`) stay on the legacy Load more flow.
 */
const CURSOR_SORT_FIELDS: Record<string, string> = { sent_at: 'sent_at' }

export function isWorkshopEstimateCursorSort(sortField?: string): boolean {
  return sortField === undefined || Object.hasOwn(CURSOR_SORT_FIELDS, sortField)
}

function estimateEpisodeKey(view: EstimateListView, queryParams: DataTableQueryParams) {
  const apiFilters = toEstimateApiFilters(view)
  return JSON.stringify({
    status: apiFilters.status ?? '',
    customerId: apiFilters.customerId ?? '',
    sentFrom: apiFilters.sentFrom ?? '',
    sentTo: apiFilters.sentTo ?? '',
    deviating: apiFilters.deviating ?? '',
    search: queryParams.search?.trim() ?? '',
    sortField: queryParams.sortField ?? '',
    sortDirection: queryParams.sortDirection ?? '',
  })
}

function useWorkshopEstimateCursorList(
  view: EstimateListView,
  queryParams: DataTableQueryParams,
  enabled: boolean,
) {
  const apiFilters = toEstimateApiFilters(view)
  const search = queryParams.search?.trim() || undefined
  const sortField = queryParams.sortField ? CURSOR_SORT_FIELDS[queryParams.sortField] : undefined
  const countParams = { ...apiFilters, search }
  const params = {
    ...countParams,
    sortField,
    sortDirection: queryParams.sortDirection,
    pagination: 'cursor',
  }
  const cursorList = useCursorList<EstimateListRow>({
    enabled,
    path: '/api/workshop/estimates',
    countPath: '/api/workshop/estimates/capped-count',
    semanticEpisodeKey: estimateEpisodeKey(view, queryParams),
    listKey: workshopEstimateKeys.cursorList(params),
    countKey: workshopEstimateKeys.cappedCount(countParams),
    params,
    countParams,
  })
  const rows = useMemo(
    () => (cursorList.rows as WorkshopEstimateListRow[]).map(toEstimateListRow),
    [cursorList.rows],
  )
  return { ...cursorList, rows }
}

/**
 * Rows and `<DataTable>` props of the estimates list: no sort or `sent_at` sort uses ADR-0035
 * infinite mode (blocks of 50, cap 2,000 rows, "1.000+" when capped, no Load more button);
 * any other sort or an unsupported-sort latch keeps the legacy AUT-795 Load more behaviour.
 */
export function useWorkshopEstimateListState(view: EstimateListView, queryParams: DataTableQueryParams) {
  const sortEligible = isWorkshopEstimateCursorSort(queryParams.sortField)
  const cursorList = useWorkshopEstimateCursorList(view, queryParams, sortEligible)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched

  const legacyQuery = useWorkshopEstimateList(toEstimateApiFilters(view), { enabled: !infiniteMode })
  const loaded = useMemo(
    () => (legacyQuery.data?.pages ?? []).flatMap((page) => page.data),
    [legacyQuery.data],
  )
  const legacyRows = useMemo<EstimateListRow[]>(
    () =>
      sortEstimateRows(
        filterEstimateRows(loaded, queryParams.search, estimateVersionStatusLabel),
        queryParams.sortField,
        queryParams.sortDirection,
      ).map(toEstimateListRow),
    [loaded, queryParams.search, queryParams.sortDirection, queryParams.sortField],
  )

  if (infiniteMode) {
    return {
      infinite: true as const,
      rows: cursorList.rows,
      isError: cursorList.tableProps.isError,
      tableProps: cursorList.tableProps,
    }
  }
  return {
    infinite: false as const,
    rows: legacyRows,
    isError: legacyQuery.isError,
    error: legacyQuery.error,
    isLoading: legacyQuery.isLoading,
    hasNextPage: legacyQuery.hasNextPage,
    isFetchingNextPage: legacyQuery.isFetchingNextPage,
    fetchNextPage: legacyQuery.fetchNextPage,
  }
}
