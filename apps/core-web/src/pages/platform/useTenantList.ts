import * as React from 'react'

import { type ListPlatformTenantsOptions, type PlatformTenant, usePlatformTenants } from '@/api/platform-tenants'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { isOnboardingOpen } from './PlatformTenantOnboarding'

const TENANT_SORT_FIELDS = ['name', 'slug', 'memberCount', 'isActive', 'createdAt'] as const

/** Old or hand-edited URLs may carry a sort field the API rejects with 400; those fall back to the default order. */
function isTenantSortField(field: string | undefined): field is (typeof TENANT_SORT_FIELDS)[number] {
  return TENANT_SORT_FIELDS.some((candidate) => candidate === field)
}

/** The setup filter is not known to the API: it loads the first 100 matches once and pages them here. */
const OPEN_SETUP_FETCH_LIMIT = 100

function toTenantListOptions(
  params: {
    search?: string
    page: number
    pageSize: number
    sortField?: string
    sortDirection?: 'asc' | 'desc'
  },
  onlyOpenSetup: boolean,
): ListPlatformTenantsOptions {
  const userSort = isTenantSortField(params.sortField)
    ? { sortField: params.sortField, sortDirection: params.sortDirection }
    : {}
  // The newest tenants are the ones most likely still in setup, so the capped fetch starts with them.
  const sort = onlyOpenSetup && !userSort.sortField ? { sortField: 'createdAt' as const, sortDirection: 'desc' as const } : userSort
  const paging = onlyOpenSetup
    ? { page: 1, limit: OPEN_SETUP_FETCH_LIMIT }
    : { page: params.page, limit: params.pageSize }
  return { includeInactive: true, search: params.search, ...paging, ...sort }
}

/** Tenants with open setup, paged on the client (see OPEN_SETUP_FETCH_LIMIT). */
export function pageOpenSetupTenants(tenants: PlatformTenant[], page: number, pageSize: number) {
  const open = tenants.filter(isOnboardingOpen)
  const pageCount = Math.max(1, Math.ceil(open.length / pageSize))
  const start = (Math.min(page, pageCount) - 1) * pageSize
  return { rows: open.slice(start, start + pageSize), pageCount }
}


/** Search, sort and paging of the tenant list, plus the "setup open" filter. */
export function useTenantList() {
  const { queryParams, setPagination, setGlobalFilter, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  // The server pages the search result: a new term starts at page one, not on a page that no longer exists.
  const handleGlobalFilterChange = React.useCallback<typeof setGlobalFilter>(
    (updater) => {
      setGlobalFilter(updater)
      setPagination((previous) => ({ ...previous, pageIndex: 0 }))
    },
    [setGlobalFilter, setPagination],
  )
  const [onlyOpenSetup, setOnlyOpenSetup] = React.useState(false)
  // The filter changes the page count: start at page one, not on a page that may no longer exist.
  const toggleOnlyOpenSetup = React.useCallback(() => {
    setOnlyOpenSetup((previous) => !previous)
    setPagination((previous) => ({ ...previous, pageIndex: 0 }))
  }, [setPagination])
  const { data: responseData, error, isLoading, refetch } = usePlatformTenants(
    toTenantListOptions(queryParams, onlyOpenSetup),
  )
  const loadedTenants = React.useMemo(() => responseData?.data ?? [], [responseData?.data])
  const { tenants, pageCount } = React.useMemo(() => {
    if (!onlyOpenSetup) {
      return { tenants: loadedTenants, pageCount: Math.max(1, responseData?.meta.totalPages ?? 1) }
    }
    const { rows, pageCount: openPageCount } = pageOpenSetupTenants(loadedTenants, queryParams.page, queryParams.pageSize)
    return { tenants: rows, pageCount: openPageCount }
  }, [loadedTenants, onlyOpenSetup, queryParams.page, queryParams.pageSize, responseData?.meta.totalPages])
  const checkedLimit = (responseData?.meta.total ?? 0) > OPEN_SETUP_FETCH_LIMIT ? OPEN_SETUP_FETCH_LIMIT : undefined

  return {
    setPagination,
    handleGlobalFilterChange,
    tableState,
    onlyOpenSetup,
    toggleOnlyOpenSetup,
    loadedTenants,
    tenants,
    pageCount,
    checkedLimit,
    error,
    isLoading,
    refetch,
  }
}
