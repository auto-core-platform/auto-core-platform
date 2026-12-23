import { useInfiniteQuery, useQuery, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { useMemo } from 'react'
import { useScopeContextDigest, useScopeContextQuarantined, useScopeContextReady } from '@/auth/use-scope-context-digest'
import { infiniteListQueryOptions, refreshInfiniteLists } from '@/lib/infinite-list-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { receivablesFilterQuery, type ReceivablesFilter } from '@/lib/receivables-filter'
import { fetchWithAuth } from './client'
import { fetchCursorListPage } from './cursor-list-fetch'
import type { components } from './generated/openapi'

const RECEIVABLES_API = '/api/finance/receivables'
export const RECEIVABLES_PAGE_LIMIT = 50

export type ReceivableRow = components['schemas']['ReceivableRowDto']
export type ReceivableCustomerRow = components['schemas']['ReceivableCustomerRowDto']
export type ReceivablesSummary = components['schemas']['ReceivablesSummaryDto']

export type ReceivablesSort = { field?: string; direction?: 'asc' | 'desc' }

export const receivablesKeys = {
  all: ['receivables'] as const,
  invoices: (filter: ReceivablesFilter, sort: ReceivablesSort, digest: string | undefined) =>
    [...receivablesKeys.all, 'invoices', filter, sort, digest ?? 'default'] as const,
  customers: (filter: ReceivablesFilter, sort: ReceivablesSort, digest: string | undefined) =>
    [...receivablesKeys.all, 'customers', filter, sort, digest ?? 'default'] as const,
  summary: (filter: ReceivablesFilter, digest: string | undefined) =>
    [...receivablesKeys.all, 'summary', filter, digest ?? 'default'] as const,
}

/**
 * Call after every payment, reversal and credit note (AUT-4203). The rows are `staleTime: 'static'`, so an
 * invalidation alone never reloads them: unmounted queries are dropped and mounted lists are read again.
 */
export function refreshReceivables(client: QueryClient): void {
  client.removeQueries({ queryKey: receivablesKeys.all, type: 'inactive' })
  void client.invalidateQueries({ queryKey: receivablesKeys.all })
  void refreshInfiniteLists(client, receivablesKeys.all)
}

function pageQuery(filter: ReceivablesFilter, sort: ReceivablesSort, cursor: string | undefined): string {
  const search = receivablesFilterQuery(filter)
  search.set('limit', String(RECEIVABLES_PAGE_LIMIT))
  if (sort.field) search.set('sortField', sort.field)
  if (sort.direction) search.set('sortDirection', sort.direction)
  if (cursor) search.set('cursor', cursor)
  return search.toString()
}

/** Rows load only once the scope handshake is done and never while it is quarantined (a tenant switch clears the list). */
function useScopedListGate(enabled: boolean) {
  const digest = useScopeContextDigest()
  const ready = useScopeContextReady()
  const quarantined = useScopeContextQuarantined()
  return { digest, enabled: enabled && ready && !quarantined }
}

type RowsPage<TRow> = Awaited<ReturnType<typeof fetchCursorListPage<TRow>>>

type ListKind = 'invoices' | 'customers'

/** One scoped, cursor-paged list of either tab; the rows of all loaded pages are flattened. */
function useReceivablesList<TRow>(kind: ListKind, filter: ReceivablesFilter, sort: ReceivablesSort) {
  const gate = useScopedListGate(true)
  const digest = gate.digest
  const path = kind === 'invoices' ? RECEIVABLES_API : `${RECEIVABLES_API}/customers`
  const queryKey = useMemo(() => receivablesKeys[kind](filter, sort, digest), [kind, filter, sort, digest])
  const query = useInfiniteQuery<RowsPage<TRow>, Error, InfiniteData<RowsPage<TRow>, string | undefined>, readonly unknown[], string | undefined>({
    ...infiniteListQueryOptions(),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey.at(-1) === queryKey.at(-1) ? previousData : undefined,
    queryKey,
    enabled: gate.enabled,
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) =>
      fetchCursorListPage<TRow>(`${path}?${pageQuery(filter, sort, pageParam)}`, signal, { expectedScopeDigest: digest }),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  })
  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data])
  return { query, rows, queryKey }
}

export function useReceivableInvoices(filter: ReceivablesFilter, sort: ReceivablesSort) {
  const list = useReceivablesList<ReceivableRow>('invoices', filter, sort)
  const meta: unknown = list.query.data?.pages[0]?.meta
  const totalCount = meta && typeof meta === 'object' && 'totalCount' in meta && typeof meta.totalCount === 'number' ? meta.totalCount : undefined
  return { ...list, totalCount }
}

/** The customer list is ordered by open total; only the direction is sortable. */
export function useReceivableCustomers(filter: ReceivablesFilter, direction: ReceivablesSort['direction']) {
  const sort = useMemo<ReceivablesSort>(() => ({ direction }), [direction])
  const list = useReceivablesList<ReceivableCustomerRow>('customers', filter, sort)
  const rows = useMemo(() => list.rows.map((row) => ({ ...row, id: row.customerId })), [list.rows])
  return { ...list, rows }
}

/** Header figures. They come from the API, never from summing the loaded rows. */
export function useReceivablesSummary(filter: ReceivablesFilter, enabled: boolean) {
  const gate = useScopedListGate(enabled)
  return useQuery<ReceivablesSummary>({
    queryKey: receivablesKeys.summary(filter, gate.digest),
    enabled: gate.enabled,
    queryFn: async ({ signal }) => {
      const query = receivablesFilterQuery(filter).toString()
      const response = await fetchWithAuth(`${RECEIVABLES_API}/summary${query ? `?${query}` : ''}`, { signal })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:receivables.summaryFailed'))
      }
      return response.json() as Promise<ReceivablesSummary>
    },
  })
}

/** Open and overdue total of one customer (customer detail badge). */
export function useCustomerReceivablesSummary(customerId: string, enabled: boolean) {
  const filter = useMemo<ReceivablesFilter>(() => ({ customerId }), [customerId])
  return useReceivablesSummary(filter, enabled)
}

/** The CSV of exactly the filtered rows. */
export async function fetchReceivablesCsv(filter: ReceivablesFilter): Promise<Blob> {
  const query = receivablesFilterQuery(filter).toString()
  const response = await fetchWithAuth(`${RECEIVABLES_API}/export.csv${query ? `?${query}` : ''}`, {
    headers: { Accept: 'text/csv' },
    timeoutMs: EXPORT_REQUEST_TIMEOUT_MS,
  })
  if (!response.ok) {
    await throwHttpError(response, i18n.t('finance:receivables.exportFailed'))
  }
  return response.blob()
}
