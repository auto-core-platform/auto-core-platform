import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useCursorList } from './cursor-list'
import {
  gewaehrleistungDueRangeParam,
  useGewaehrleistungDueList,
  vehicleGewaehrleistungKeys,
  type GewaehrleistungDueWindow,
  type GewaehrleistungFollowUpStand,
  type VehicleGewaehrleistungDueRow,
} from './vehicle-stock'

const NO_ROWS: VehicleGewaehrleistungDueRow[] = []

/** The one column the server can order by; the table column key and the API sort field differ. */
const CURSOR_SORT_COLUMN = 'warrantyEnds'
const CURSOR_SORT_FIELD = 'gewaehrleistung_ends_on'

type DueQuery = Pick<DataTableQueryParams, 'search' | 'sortField' | 'sortDirection'>

/**
 * Cursor mode serves the server order (end day) of the window. Search and the other column sorts run in the browser
 * over the full unpaged list, so they keep that list.
 */
export function isGewaehrleistungDueCursorEligible(query: DueQuery): boolean {
  if (query.search?.trim()) return false
  return query.sortField === undefined || query.sortField === CURSOR_SORT_COLUMN
}

/** The site filter: omitted = active site, `ALL` = every site the user may use, else one site id. */
function siteParam(siteId: string | undefined): Record<string, string> {
  return siteId ? { siteId } : {}
}

function cursorParams(days: GewaehrleistungDueWindow, stand: GewaehrleistungFollowUpStand, query: DueQuery, siteId?: string) {
  const sorted = query.sortField === CURSOR_SORT_COLUMN
  return {
    ...gewaehrleistungDueRangeParam(days),
    followUpStand: stand,
    ...siteParam(siteId),
    sortField: sorted ? CURSOR_SORT_FIELD : undefined,
    sortDirection: sorted ? (query.sortDirection ?? 'asc') : undefined,
  }
}

/**
 * Rows and `<DataTable>` props of the warranty-due list. The default order and the end-day sort scroll without pages
 * (blocks of 50, cap 2,000, "1.000+" only when the count is capped); search and every other sort keep the unpaged
 * list. Only the active mode requests.
 */
export function useGewaehrleistungDueListState(
  days: GewaehrleistungDueWindow,
  stand: GewaehrleistungFollowUpStand,
  query: DueQuery,
  siteId?: string,
) {
  const cursorEligible = isGewaehrleistungDueCursorEligible(query)
  const params = cursorParams(days, stand, query, siteId)
  const countParams = { ...gewaehrleistungDueRangeParam(days), followUpStand: stand, ...siteParam(siteId) }
  const cursorList = useCursorList<VehicleGewaehrleistungDueRow>({
    enabled: cursorEligible,
    path: '/api/vehicle-stock/gewaehrleistung-due',
    countPath: '/api/vehicle-stock/gewaehrleistung-due/capped-count',
    semanticEpisodeKey: JSON.stringify(params),
    listKey: vehicleGewaehrleistungKeys.cursorList(params),
    countKey: vehicleGewaehrleistungKeys.cappedCount(countParams),
    params,
    countParams,
  })
  const infiniteMode = cursorEligible && cursorList.tableProps.scopeOffsetLatch !== true
  const unpaged = useGewaehrleistungDueList(days, stand, { enabled: !infiniteMode, siteId })
  if (infiniteMode) {
    return { infinite: true as const, rows: cursorList.rows, tableProps: cursorList.tableProps }
  }
  return {
    infinite: false as const,
    rows: unpaged.data?.data ?? NO_ROWS,
    isLoading: unpaged.isLoading,
    isError: unpaged.isError,
    hasUsableData: unpaged.data !== undefined,
    refetch: unpaged.refetch,
  }
}
