import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { LegacyOpenItemAgeBucket, LegacyOpenItemSort, LegacyOpenItemSortField } from '@/lib/legacy-open-items-view'
import { fetchWithAuth } from './client'

const LEGACY_OPEN_ITEMS_API = '/api/finance/legacy-open-items'

export type LegacyOpenItem = components['schemas']['LegacyOpenItemResponseDto']
export type LegacyOpenItemList = components['schemas']['LegacyOpenItemListResponseDto']
export type LegacyOpenItemOverdueFlag = components['schemas']['LegacyOpenItemOverdueFlagDto']
export type LegacyOpenItemCustomerSummary = components['schemas']['LegacyOpenItemCustomerSummaryDto']

export type LegacyOpenItemClosureCandidate = components['schemas']['LegacyOpenItemClosureCandidateDto']

export interface LegacyOpenItemFilter {
  overdue?: boolean
  includeSettled?: boolean
  customerId?: string
  search?: string
  bucket?: LegacyOpenItemAgeBucket
  sort?: LegacyOpenItemSortField
  direction?: LegacyOpenItemSort['direction']
}

export const LEGACY_OPEN_ITEMS_PAGE_SIZE = 50

export const legacyOpenItemKeys = {
  all: ['legacy-open-items'] as const,
  list: (filter: LegacyOpenItemFilter, page: number) => [...legacyOpenItemKeys.all, 'list', filter, page] as const,
  overdueFlag: (customerId: string) => [...legacyOpenItemKeys.all, 'overdue-flag', customerId] as const,
  summary: (customerId: string) => [...legacyOpenItemKeys.all, 'summary', customerId] as const,
  closure: () => [...legacyOpenItemKeys.all, 'closure'] as const,
}

export function buildLegacyOpenItemQuery(filter: LegacyOpenItemFilter, page?: number): string {
  const params = new URLSearchParams()
  if (page !== undefined) {
    params.set('page', String(page))
    params.set('pageSize', String(LEGACY_OPEN_ITEMS_PAGE_SIZE))
  }
  if (filter.overdue) params.set('overdue', 'true')
  if (filter.includeSettled) params.set('includeSettled', 'true')
  if (filter.customerId) params.set('customerId', filter.customerId)
  if (filter.search) params.set('search', filter.search)
  if (filter.bucket) params.set('bucket', filter.bucket)
  if (filter.sort) params.set('sort', filter.sort)
  if (filter.direction) params.set('direction', filter.direction)
  return params.toString()
}

export function useLegacyOpenItems(filter: LegacyOpenItemFilter, page: number) {
  return useQuery<LegacyOpenItemList>({
    queryKey: legacyOpenItemKeys.list(filter, page),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}?${buildLegacyOpenItemQuery(filter, page)}`)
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

/** Amount-free "has overdue legacy items" hint for roles that may not read the items. */
export function useLegacyOpenItemOverdueFlag(customerId: string, enabled: boolean) {
  return useQuery<LegacyOpenItemOverdueFlag>({
    queryKey: legacyOpenItemKeys.overdueFlag(customerId),
    enabled,
    retry: false,
    queryFn: async () => {
      const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/customers/${customerId}/overdue-flag`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:legacyOpenItems.loadFailed'))
      }
      return response.json() as Promise<LegacyOpenItemOverdueFlag>
    },
  })
}

/** Legal entities whose legacy stock can be closed. Disabled for roles that may not close it. */
export function useLegacyOpenItemClosurePreview(enabled: boolean) {
  return useQuery<components['schemas']['LegacyOpenItemClosurePreviewDto']>({
    queryKey: legacyOpenItemKeys.closure(),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/closure`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:legacyOpenItems.close.loadFailed'))
      }
      return response.json() as Promise<components['schemas']['LegacyOpenItemClosurePreviewDto']>
    },
  })
}

/** Closes the confirmed stock; every legacy view is reloaded, also after a refusal (the stock changed). */
export function useCloseLegacyOpenItems() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['legacy-open-items', 'close'],
    mutationFn: async (candidate: LegacyOpenItemClosureCandidate) => {
      const body: components['schemas']['CloseLegacyOpenItemsDto'] = {
        legal_entity_id: candidate.legal_entity_id,
        expected_count: candidate.count,
        expected_remaining_amount: candidate.remaining_amount,
        expected_as_of: candidate.as_of,
      }
      const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/closure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:legacyOpenItems.close.failed'))
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: legacyOpenItemKeys.all }),
  })
}

export async function fetchLegacyOpenItemsCsv(filter: LegacyOpenItemFilter): Promise<Blob> {
  const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/export?${buildLegacyOpenItemQuery(filter)}`, {
    headers: { Accept: 'text/csv', 'Accept-Language': i18n.language.startsWith('en') ? 'en' : 'de' },
    timeoutMs: EXPORT_REQUEST_TIMEOUT_MS,
  })
  if (!response.ok) {
    await throwHttpError(response, i18n.t('finance:legacyOpenItems.exportFailed'))
  }
  return response.blob()
}
