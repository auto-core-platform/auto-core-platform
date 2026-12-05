import { useQuery } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'

const LEGACY_OPEN_ITEMS_API = '/api/finance/legacy-open-items'

export type LegacyOpenItem = components['schemas']['LegacyOpenItemResponseDto']
export type LegacyOpenItemList = components['schemas']['LegacyOpenItemListResponseDto']
export type LegacyOpenItemCustomerSummary = components['schemas']['LegacyOpenItemCustomerSummaryDto']

export interface LegacyOpenItemFilter {
  overdue?: boolean
  customerId?: string
}

export const legacyOpenItemKeys = {
  all: ['legacy-open-items'] as const,
  list: (filter: LegacyOpenItemFilter) => [...legacyOpenItemKeys.all, 'list', filter] as const,
  summary: (customerId: string) => [...legacyOpenItemKeys.all, 'summary', customerId] as const,
}

export function buildLegacyOpenItemQuery(filter: LegacyOpenItemFilter): string {
  const params = new URLSearchParams()
  if (filter.overdue) params.set('overdue', 'true')
  if (filter.customerId) params.set('customerId', filter.customerId)
  const query = params.toString()
  return query ? `?${query}` : ''
}

export function useLegacyOpenItems(filter: LegacyOpenItemFilter) {
  return useQuery<LegacyOpenItemList>({
    queryKey: legacyOpenItemKeys.list(filter),
    queryFn: async () => {
      const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}${buildLegacyOpenItemQuery(filter)}`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:legacyOpenItems.loadFailed'))
      }
      return response.json() as Promise<LegacyOpenItemList>
    },
  })
}

/** Net open amount of one customer. Disabled for roles that may not read the list. */
export function useLegacyOpenItemCustomerSummary(customerId: string, enabled: boolean) {
  return useQuery<LegacyOpenItemCustomerSummary>({
    queryKey: legacyOpenItemKeys.summary(customerId),
    enabled,
    retry: false,
    queryFn: async () => {
      const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/customers/${customerId}/summary`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:legacyOpenItems.loadFailed'))
      }
      return response.json() as Promise<LegacyOpenItemCustomerSummary>
    },
  })
}

export async function fetchLegacyOpenItemsCsv(filter: LegacyOpenItemFilter): Promise<Blob> {
  const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/export${buildLegacyOpenItemQuery(filter)}`, {
    headers: { Accept: 'text/csv' },
  })
  if (!response.ok) {
    await throwHttpError(response, i18n.t('finance:legacyOpenItems.exportFailed'))
  }
  return response.blob()
}
