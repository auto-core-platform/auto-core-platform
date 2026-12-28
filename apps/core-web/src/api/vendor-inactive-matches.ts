import { useQuery } from '@tanstack/react-query'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { fetchWithAuth } from './client'
import { vendorFilters } from './vendor-list'
import { vendorKeys } from './vendor-keys'

/** How many deactivated suppliers the current search would add with "Inaktive anzeigen"; idle without a search. */
export function useInactiveVendorMatches(query: DataTableQueryParams, includeInactive: boolean) {
  const { search, brandIds } = vendorFilters(query, includeInactive)
  const { data } = useQuery({
    queryKey: vendorKeys.inactiveMatches(search, brandIds),
    enabled: !includeInactive && search !== undefined,
    queryFn: async (): Promise<number> => {
      const params = new URLSearchParams({ search: search ?? '', onlyInactive: 'true', page: '1', pageSize: '1' })
      if (brandIds) params.set('brandIds', brandIds)
      const res = await fetchWithAuth(`/api/vendors?${params}`)
      if (!res.ok) throw new Error('Failed to count inactive vendors')
      const body = (await res.json()) as { meta: { total: number } }
      return body.meta.total
    },
  })
  return !includeInactive && search !== undefined ? (data ?? 0) : 0
}
