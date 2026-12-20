import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useCursorList } from './cursor-list'
import { useOffsetLatchPage } from './cursor-recovery'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'
import { resolveListSearch } from './data-table-query'
import type { Vendor } from './types'
import { useVendors } from './vendors'
import { vendorKeys } from './vendor-keys'

/** Cursor sort of the supplier list (ADR-0035 §3): the name column. Email and account number stay offset. */
const CURSOR_SORT_FIELDS = new Set(['name'])

const NO_VENDORS: Vendor[] = []

/** Cursor mode is only the default order or the name sort; any other sort keeps offset pages. */
export function isVendorCursorEligible(query: DataTableQueryParams): boolean {
  return query.sortField === undefined || CURSOR_SORT_FIELDS.has(query.sortField)
}

/** Column id of the brand facet; its URL form is `filter_supportedBrands=1,2` (brand ids). */
export const VENDOR_BRAND_FILTER_FIELD = 'supportedBrands'

export function vendorFilters(query: DataTableQueryParams, includeInactive: boolean) {
  return {
    search: resolveListSearch(query, ['name']) || undefined,
    brandIds: query.filters.find((filter) => filter.field === VENDOR_BRAND_FILTER_FIELD)?.value || undefined,
    includeInactive: includeInactive ? 'true' : undefined,
  }
}

function vendorEpisodeKey(query: DataTableQueryParams, includeInactive: boolean) {
  return JSON.stringify({
    search: vendorFilters(query, includeInactive).search ?? '',
    brandIds: vendorFilters(query, includeInactive).brandIds ?? '',
    includeInactive,
    sortField: query.sortField ?? '',
    sortDirection: query.sortDirection ?? '',
  })
}

function useVendorCursorList(query: DataTableQueryParams, enabled: boolean, includeInactive: boolean) {
  const filters = vendorFilters(query, includeInactive)
  const params = { ...filters, sortField: query.sortField, sortDirection: query.sortDirection }
  return useCursorList<Vendor>({
    enabled,
    path: '/api/vendors',
    countPath: '/api/vendors/capped-count',
    semanticEpisodeKey: vendorEpisodeKey(query, includeInactive),
    listKey: vendorKeys.cursorList(params),
    countKey: vendorKeys.cappedCount(filters),
    params,
    countParams: filters,
  })
}

/**
 * Rows and `<DataTable>` props of the supplier list. No sort or the name sort scrolls without pages (blocks of 50,
 * cap 2,000, "1.000+" only when the count is capped); email and account number sorts keep offset pages.
 * Only the active mode requests.
 */
export function useVendorListState(query: DataTableQueryParams, includeInactive = false) {
  const sortEligible = isVendorCursorEligible(query)
  const cursorList = useVendorCursorList(query, sortEligible, includeInactive)
  const offsetLatched = cursorList.tableProps.scopeOffsetLatch === true
  const infiniteMode = sortEligible && !offsetLatched
  const episodeKey = vendorEpisodeKey(query, includeInactive)
  const offset = useOffsetLatchPage(episodeKey, offsetLatched, query.page)
  const scope = useOffsetScopeGate(vendorKeys.lists())
  const offsetList = useVendors(
    { ...query, page: offset.page },
    {
      enabled: !infiniteMode && scope.enabled,
      offsetEpisodeKey: episodeKey,
      fresh: offset.handoffPending,
      scopeDigest: scope.digest,
      includeInactive,
    },
  )
  if (infiniteMode) {
    return { vendors: cursorList.rows, dataUpdatedAt: cursorList.dataUpdatedAt, tableProps: cursorList.tableProps }
  }
  const data = offsetList.data
  const pageCount = data?.meta.pageCount ?? 1
  return {
    vendors: scope.hidden ? NO_VENDORS : (data?.data ?? NO_VENDORS),
    dataUpdatedAt: offsetList.dataUpdatedAt,
    tableProps: {
      ...scopedOffsetTableProps(offsetList, scope, pageCount),
      isFetching: offsetList.isFetching,
      isPlaceholderData: offsetList.isPlaceholderData,
      hasUsableData: data !== undefined,
    },
  }
}
