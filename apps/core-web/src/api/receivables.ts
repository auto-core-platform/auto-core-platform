import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { useMemo } from 'react'
import { useScopeContextDigest, useScopeContextQuarantined, useScopeContextReady } from '@/auth/use-scope-context-digest'
import { infiniteListQueryOptions } from '@/lib/infinite-list-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { receivablesFilterQuery, type ReceivablesFilter } from '@/lib/receivables-filter'
import { fetchWithAuth } from './client'
import { fetchCursorListPage } from './cursor-list-fetch'
import { refreshReceivables } from './receivables-refresh'
import type { components } from './generated/openapi'

const RECEIVABLES_API = '/api/finance/receivables'
export const RECEIVABLES_PAGE_LIMIT = 50

export type ReceivableRow = components['schemas']['ReceivableRowDto']
export type ReceivableCustomerRow = components['schemas']['ReceivableCustomerRowDto']
export type ReceivablesSummary = components['schemas']['ReceivablesSummaryDto']
export type OpenVehicleDeposit = components['schemas']['OpenVehicleDepositDto']
export type CollectionContactOutcome = components['schemas']['CollectionContactOutcome']

export type ReceivablesSort = { field?: string; direction?: 'asc' | 'desc' }

export const receivablesKeys = {
  all: ['receivables'] as const,
  invoices: (filter: ReceivablesFilter, sort: ReceivablesSort, digest: string | undefined) =>
    [...receivablesKeys.all, 'invoices', filter, sort, digest ?? 'default'] as const,
  customers: (filter: ReceivablesFilter, sort: ReceivablesSort, digest: string | undefined) =>
    [...receivablesKeys.all, 'customers', filter, sort, digest ?? 'default'] as const,
  summary: (filter: ReceivablesFilter, digest: string | undefined) =>
    [...receivablesKeys.all, 'summary', filter, digest ?? 'default'] as const,
  customerOpen: (customerId: string, digest: string | undefined) =>
    [...receivablesKeys.all, 'customer-open', customerId, digest ?? 'default'] as const,
  oldestOpen: (limit: number, digest: string | undefined) => [...receivablesKeys.all, 'oldest-open', limit, digest ?? 'default'] as const,
  openAdvances: () => [...receivablesKeys.all, 'advances'] as const,
  advanceCandidates: (invoiceId: string) => [...receivablesKeys.all, 'advance-candidates', invoiceId] as const,
  transferCandidates: (customerId: string, digest: string | undefined) =>
    [...receivablesKeys.all, 'transfer-candidates', customerId, digest ?? 'default'] as const,
  openDeposits: (digest: string | undefined) => [...receivablesKeys.all, 'deposits', digest ?? 'default'] as const,
  /** Dunning notices due today: under the receivables root, so a recorded payment refreshes them. */
  dunningDue: (digest: string | undefined) => [...receivablesKeys.all, 'dunning-due', digest ?? 'default'] as const,
}

function pageQuery(filter: ReceivablesFilter, sort: ReceivablesSort, cursor: string | undefined, limit = RECEIVABLES_PAGE_LIMIT): string {
  const search = receivablesFilterQuery(filter)
  search.set('limit', String(limit))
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

/**
 * The open items due longest ago, for the dashboard. A normal query, not a cursor list: a booked payment or an issued
 * invoice reloads it, like the sums beside it.
 */
export function useOldestOpenReceivables(limit: number) {
  const gate = useScopedListGate(true)
  const digest = gate.digest
  return useQuery({
    queryKey: receivablesKeys.oldestOpen(limit, digest),
    enabled: gate.enabled,
    queryFn: async ({ signal }) => {
      const search = pageQuery({}, { field: 'dueDate', direction: 'asc' }, undefined, limit)
      const page = await fetchCursorListPage<ReceivableRow>(`${RECEIVABLES_API}?${search}`, signal, { expectedScopeDigest: digest })
      return page.data
    },
  })
}

/** Header figures. They come from the API, never from summing the loaded rows. */
export function useReceivablesSummary(filter: ReceivablesFilter, enabled: boolean, refetchOnMount?: 'always') {
  const gate = useScopedListGate(enabled)
  return useQuery<ReceivablesSummary>({
    refetchOnMount,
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
export function useCustomerReceivablesSummary(customerId: string, enabled: boolean, refetchOnMount?: 'always') {
  const filter = useMemo<ReceivablesFilter>(() => ({ customerId }), [customerId])
  return useReceivablesSummary(filter, enabled, refetchOnMount)
}

/**
 * Every open item of one customer (customer detail invoice tab), all pages in one read. Unlike the `static` lists
 * above, an invalidation reloads it together with the summary: the tab has no "refresh list" button.
 */
export function useCustomerOpenReceivables(customerId: string, enabled: boolean) {
  const gate = useScopedListGate(enabled)
  const digest = gate.digest
  return useQuery<ReceivableRow[]>({
    queryKey: receivablesKeys.customerOpen(customerId, digest),
    enabled: gate.enabled,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      const rows: ReceivableRow[] = []
      let cursor: string | undefined
      do {
        const url = `${RECEIVABLES_API}?${pageQuery({ customerId }, {}, cursor)}`
        const page = await fetchCursorListPage<ReceivableRow>(url, signal, { expectedScopeDigest: digest })
        rows.push(...page.data)
        cursor = page.meta.nextCursor ?? undefined
      } while (cursor)
      return rows
    },
  })
}

/** Deposits on cars not yet sold, and those kept as customer credit (AUT-4444). Read anew on every visit. */
export function useOpenVehicleDeposits() {
  const gate = useScopedListGate(true)
  return useQuery<OpenVehicleDeposit[]>({
    queryKey: receivablesKeys.openDeposits(gate.digest),
    enabled: gate.enabled,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`${RECEIVABLES_API}/deposits`, { signal })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:receivables.deposits.failed'))
      }
      const body = (await response.json()) as components['schemas']['OpenVehicleDepositsDto']
      return body.items
    },
  })
}

export type PayBackDepositInput = { depositId: string } & components['schemas']['PayBackVehicleDepositDto']

/** Pays a deposit kept as customer credit back; the list is read anew afterwards. */
export function usePayBackVehicleDeposit() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...receivablesKeys.all, 'deposits', 'pay-back'],
    mutationFn: async ({ depositId, method }: PayBackDepositInput) => {
      const response = await fetchWithAuth(`${RECEIVABLES_API}/deposits/${depositId}/pay-back`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method }),
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:receivables.deposits.payBackFailed'))
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: receivablesKeys.all }),
  })
}

export type RecordCollectionContactInput = { customerId: string } & components['schemas']['RecordReceivableContactDto']

/** Records a collection call; the lists are read anew so the row shows it. */
export function useRecordCollectionContact() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...receivablesKeys.all, 'contacts'],
    mutationFn: async ({ customerId, ...body }: RecordCollectionContactInput) => {
      const response = await fetchWithAuth(`${RECEIVABLES_API}/customers/${customerId}/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:receivables.contact.saveFailed'))
      }
    },
    onSuccess: () => refreshReceivables(queryClient),
  })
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
