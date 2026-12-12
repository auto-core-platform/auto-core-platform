import * as React from 'react'
import { useSearchParams } from 'react-router-dom'

import { type ListPlatformTenantsOptions, type PlatformTenant, usePlatformTenants } from '@/api/platform-tenants'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { isOnboardingOpen } from './PlatformTenantOnboarding'

export const TENANT_STATUS_FILTERS = ['all', 'active', 'inactive'] as const
export type TenantStatusFilter = (typeof TENANT_STATUS_FILTERS)[number]
const DEFAULT_STATUS_FILTER: TenantStatusFilter = 'active'
const STATUS_PARAM = 'status'

/** A hand-edited or old link with an unknown status shows the default instead of an empty list. */
export function parseTenantStatusFilter(value: string | null): TenantStatusFilter {
  return TENANT_STATUS_FILTERS.find((candidate) => candidate === value) ?? DEFAULT_STATUS_FILTER
}

function statusListOptions(status: TenantStatusFilter): Pick<ListPlatformTenantsOptions, 'includeInactive' | 'onlyInactive'> {
  if (status === 'inactive') return { onlyInactive: true }
  return status === 'all' ? { includeInactive: true } : {}
}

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
  status: TenantStatusFilter,
): ListPlatformTenantsOptions {
  if (onlyOpenSetup) {
    // The newest tenants are the ones most likely still in setup, so the capped fetch always starts with them.
    // The sort the user picked is applied to the loaded rows (see pageOpenSetupTenants).
    return {
      ...statusListOptions(status),
      search: params.search,
      page: 1,
      limit: OPEN_SETUP_FETCH_LIMIT,
      sortField: 'createdAt',
      sortDirection: 'desc',
    }
  }
  const sort = isTenantSortField(params.sortField)
    ? { sortField: params.sortField, sortDirection: params.sortDirection }
    : {}
  return { ...statusListOptions(status), search: params.search, page: params.page, limit: params.pageSize, ...sort }
}

const TENANT_COMPARATORS: Record<(typeof TENANT_SORT_FIELDS)[number], (a: PlatformTenant, b: PlatformTenant) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  slug: (a, b) => a.slug.localeCompare(b.slug),
  memberCount: (a, b) => a.memberCount - b.memberCount,
  isActive: (a, b) => Number(a.isActive) - Number(b.isActive),
  createdAt: (a, b) => a.createdAt.localeCompare(b.createdAt),
}

/** Applies the column sort of the URL to rows the server returned newest first; no sort keeps that order. */
function sortLoadedTenants(tenants: PlatformTenant[], sortField?: string, sortDirection?: 'asc' | 'desc') {
  if (!isTenantSortField(sortField)) return tenants
  const sign = sortDirection === 'desc' ? -1 : 1
  return [...tenants].sort((a, b) => sign * TENANT_COMPARATORS[sortField](a, b))
}

/** Tenants with open setup, paged on the client (see OPEN_SETUP_FETCH_LIMIT). */
export function pageOpenSetupTenants(
  tenants: PlatformTenant[],
  page: number,
  pageSize: number,
  sort: { sortField?: string; sortDirection?: 'asc' | 'desc' } = {},
) {
  const open = sortLoadedTenants(tenants.filter(isOnboardingOpen), sort.sortField, sort.sortDirection)
  const pageCount = Math.max(1, Math.ceil(open.length / pageSize))
  const start = (Math.min(page, pageCount) - 1) * pageSize
  return { rows: open.slice(start, start + pageSize), pageCount }
}

/** Status filter kept in the URL (`?status=`); the default is not written. */
function useTenantStatusFilter(resetPage: () => void) {
  const [searchParams, setSearchParams] = useSearchParams()
  const status = parseTenantStatusFilter(searchParams.get(STATUS_PARAM))
  const setStatus = React.useCallback(
    (next: TenantStatusFilter) => {
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous)
          if (next === DEFAULT_STATUS_FILTER) params.delete(STATUS_PARAM)
          else params.set(STATUS_PARAM, next)
          params.delete('page')
          return params
        },
        { replace: true },
      )
      resetPage()
    },
    [resetPage, setSearchParams],
  )
  return { status, setStatus }
}

/** Matches per status for the current search; inactive is the rest of all. */
function useTenantStatusCounts(search: string | undefined) {
  const all = usePlatformTenants({ includeInactive: true, search, page: 1, limit: 1 })
  const active = usePlatformTenants({ search, page: 1, limit: 1 })
  const total = all.data?.meta.total
  const activeTotal = active.data?.meta.total
  if (total === undefined || activeTotal === undefined) return undefined
  return { all: total, active: activeTotal, inactive: Math.max(0, total - activeTotal) }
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
  const resetPage = React.useCallback(() => setPagination((previous) => ({ ...previous, pageIndex: 0 })), [setPagination])
  const { status, setStatus } = useTenantStatusFilter(resetPage)
  const statusCounts = useTenantStatusCounts(queryParams.search)
  const [onlyOpenSetup, setOnlyOpenSetup] = React.useState(false)
  // The filter changes the page count: start at page one, not on a page that may no longer exist.
  const toggleOnlyOpenSetup = React.useCallback(() => {
    setOnlyOpenSetup((previous) => !previous)
    setPagination((previous) => ({ ...previous, pageIndex: 0 }))
  }, [setPagination])
  const { data: responseData, error, isLoading, refetch } = usePlatformTenants(
    toTenantListOptions(queryParams, onlyOpenSetup, status),
  )
  const loadedTenants = React.useMemo(() => responseData?.data ?? [], [responseData?.data])
  const { tenants, pageCount } = React.useMemo(() => {
    if (!onlyOpenSetup) {
      return { tenants: loadedTenants, pageCount: Math.max(1, responseData?.meta.totalPages ?? 1) }
    }
    const { rows, pageCount: openPageCount } = pageOpenSetupTenants(loadedTenants, queryParams.page, queryParams.pageSize, queryParams)
    return { tenants: rows, pageCount: openPageCount }
  }, [loadedTenants, onlyOpenSetup, queryParams, responseData?.meta.totalPages])
  const checkedLimit = (responseData?.meta.total ?? 0) > OPEN_SETUP_FETCH_LIMIT ? OPEN_SETUP_FETCH_LIMIT : undefined

  return {
    setPagination,
    handleGlobalFilterChange,
    tableState,
    status,
    setStatus,
    statusCounts,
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
