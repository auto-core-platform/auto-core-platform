import { useQuery } from '@tanstack/react-query'
import { useScopeContextDigest, useScopeContextQuarantined, useScopeContextReady } from '@/auth/use-scope-context-digest'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type InventoryValueReport = components['schemas']['InventoryValueReportDto']

/** Stichtag, legal entity and site; empty means today, the active site's entity and all its sites. */
export type InventoryValueFilter = {
  date?: string
  legalEntityId?: string
  siteId?: string
}

export function useInventoryValue(filter: InventoryValueFilter) {
  const digest = useScopeContextDigest()
  const ready = useScopeContextReady()
  const quarantined = useScopeContextQuarantined()
  return useQuery<InventoryValueReport>({
    queryKey: ['inventory-value', filter, digest ?? 'default'],
    enabled: ready && !quarantined,
    // Stock moves all day: a re-opened report must not show an older sum.
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      const search = new URLSearchParams(
        Object.entries(filter).filter((entry): entry is [string, string] => Boolean(entry[1])),
      ).toString()
      const response = await fetchWithAuth(`/api/inventory-value${search ? `?${search}` : ''}`, { signal })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('inventory:value.loadFailed'))
      }
      return response.json() as Promise<InventoryValueReport>
    },
  })
}
