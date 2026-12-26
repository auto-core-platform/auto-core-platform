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
export type LegacyOpenItemCustomerTotals = components['schemas']['LegacyOpenItemCustomerTotalListResponseDto']
export type LegacyOpenItemCustomerOptions = components['schemas']['LegacyOpenItemCustomerOptionsResponseDto']
export type LegacyOpenItemOverdueFlag = components['schemas']['LegacyOpenItemOverdueFlagDto']
export type LegacyOpenItemOverdueFlags = components['schemas']['LegacyOpenItemOverdueFlagsDto']
export type LegacyOpenItemOverdueCustomer = components['schemas']['LegacyOpenItemOverdueCustomerDto']
export type LegacyOpenItemCustomerSummary = components['schemas']['LegacyOpenItemCustomerSummaryDto']

export type LegacyOpenItemClosureCandidate = components['schemas']['LegacyOpenItemClosureCandidateDto']

export interface LegacyOpenItemFilter {
  overdue?: boolean
  includeSettled?: boolean
  noDueDate?: boolean
  customerId?: string
  legalEntityId?: string
  search?: string
  bucket?: LegacyOpenItemAgeBucket
  sort?: LegacyOpenItemSortField
  direction?: LegacyOpenItemSort['direction']
}

export const LEGACY_OPEN_ITEMS_PAGE_SIZE = 50

export const legacyOpenItemKeys = {
  all: ['legacy-open-items'] as const,
  list: (filter: LegacyOpenItemFilter, page: number) => [...legacyOpenItemKeys.all, 'list', filter, page] as const,
  customers: (filter: LegacyOpenItemFilter, page: number) =>
    [...legacyOpenItemKeys.all, 'customers', filter, page] as const,
  customerOptions: (query: string) => [...legacyOpenItemKeys.all, 'customer-options', query] as const,
  overdueFlag: (customerId: string) => [...legacyOpenItemKeys.all, 'overdue-flag', customerId] as const,
  overdueFlags: (customerIds: readonly string[]) => [...legacyOpenItemKeys.all, 'overdue-flags', ...customerIds] as const,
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
  if (filter.noDueDate) params.set('noDueDate', 'true')
  // These go into the query under their own name, when set.
  for (const key of ['customerId', 'legalEntityId', 'search', 'bucket', 'sort', 'direction'] as const) {
    const value = filter[key]
    if (value) params.set(key, value)
  }
  return params.toString()
}

async function readLegacyOpenItemJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    await throwHttpError(response, i18n.t('finance:legacyOpenItems.loadFailed'))
  }
  return response.json() as Promise<T>
}

export function useLegacyOpenItems(filter: LegacyOpenItemFilter, page: number, enabled = true) {
  return useQuery<LegacyOpenItemList>({
    queryKey: legacyOpenItemKeys.list(filter, page),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      readLegacyOpenItemJson(await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}?${buildLegacyOpenItemQuery(filter, page)}`)),
  })
}

/** Per-customer totals, one page at a time; only the customer view loads them. */
export function useLegacyOpenItemCustomers(filter: LegacyOpenItemFilter, page: number, enabled: boolean) {
  return useQuery<LegacyOpenItemCustomerTotals>({
    queryKey: legacyOpenItemKeys.customers(filter, page),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      readLegacyOpenItemJson(
        await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/customers?${buildLegacyOpenItemQuery(filter, page)}`),
      ),
  })
}

/** Customer filter choices from the server: by typed name, or the one preselected `customerId`. */
export function useLegacyOpenItemCustomerOptions(
  query: { search?: string; customerId?: string },
  enabled: boolean,
) {
  const params = new URLSearchParams()
  if (query.search) params.set('search', query.search)
  if (query.customerId) params.set('customerId', query.customerId)
  const queryString = params.toString()
  return useQuery<LegacyOpenItemCustomerOptions>({
    queryKey: legacyOpenItemKeys.customerOptions(queryString),
    enabled,
    queryFn: async () => {
      const suffix = queryString ? `?${queryString}` : ''
      return readLegacyOpenItemJson(await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/customer-options${suffix}`))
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

/** The flag for a whole hit list in one request: the customers with something overdue. */
export function useLegacyOpenItemOverdueFlags(customerIds: readonly string[], enabled: boolean) {
  return useQuery<LegacyOpenItemOverdueFlags>({
    queryKey: legacyOpenItemKeys.overdueFlags(customerIds),
    enabled: enabled && customerIds.length > 0,
    retry: false,
    queryFn: async () => {
      const response = await fetchWithAuth(`${LEGACY_OPEN_ITEMS_API}/overdue-flags?customerIds=${customerIds.map(encodeURIComponent).join(',')}`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:legacyOpenItems.loadFailed'))
      }
      return response.json() as Promise<LegacyOpenItemOverdueFlags>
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
