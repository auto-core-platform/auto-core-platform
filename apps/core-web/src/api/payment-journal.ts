import { useMemo } from 'react'
import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { useScopeContextDigest, useScopeContextQuarantined, useScopeContextReady } from '@/auth/use-scope-context-digest'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { infiniteListQueryOptions } from '@/lib/infinite-list-query'
import { paymentJournalFilterQuery, type PaymentJournalFilter } from '@/lib/payment-journal-filter'
import { fetchWithAuth } from './client'
import { fetchCursorListPage } from './cursor-list-fetch'
import type { components } from './generated/openapi'

const PAYMENT_JOURNAL_API = '/api/finance/payment-journal'
export const PAYMENT_JOURNAL_PAGE_LIMIT = 50

export type PaymentJournalRow = components['schemas']['PaymentJournalRowDto']
export type PaymentJournalSummary = components['schemas']['PaymentJournalSummaryDto']

export const paymentJournalKeys = {
  all: ['payment-journal'] as const,
  list: (filter: PaymentJournalFilter, digest: string | undefined) =>
    [...paymentJournalKeys.all, 'list', filter, digest ?? 'default'] as const,
  summary: (filter: PaymentJournalFilter, digest: string | undefined) =>
    [...paymentJournalKeys.all, 'summary', filter, digest ?? 'default'] as const,
}

/** Nothing loads before the scope handshake is done or while it is quarantined (tenant switch). */
function useScopedGate() {
  const digest = useScopeContextDigest()
  const ready = useScopeContextReady()
  const quarantined = useScopeContextQuarantined()
  return { digest, enabled: ready && !quarantined }
}

type RowsPage = Awaited<ReturnType<typeof fetchCursorListPage<PaymentJournalRow>>>

export function usePaymentJournalRows(filter: PaymentJournalFilter) {
  const { digest, enabled } = useScopedGate()
  const queryKey = useMemo(() => paymentJournalKeys.list(filter, digest), [filter, digest])
  const query = useInfiniteQuery<RowsPage, Error, InfiniteData<RowsPage, string | undefined>, readonly unknown[], string | undefined>({
    ...infiniteListQueryOptions(),
    queryKey,
    enabled,
    // Payments arrive during the day: a re-opened journal must not show this morning's list.
    refetchOnMount: 'always',
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) => {
      const search = paymentJournalFilterQuery(filter)
      search.set('limit', String(PAYMENT_JOURNAL_PAGE_LIMIT))
      if (pageParam) search.set('cursor', pageParam)
      return fetchCursorListPage<PaymentJournalRow>(`${PAYMENT_JOURNAL_API}?${search.toString()}`, signal, {
        expectedScopeDigest: digest,
      })
    },
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  })
  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data])
  return { query, rows, queryKey }
}

/** Totals of the whole filter, from the API, never summed from the loaded rows. */
export function usePaymentJournalSummary(filter: PaymentJournalFilter) {
  const { digest, enabled } = useScopedGate()
  return useQuery<PaymentJournalSummary>({
    queryKey: paymentJournalKeys.summary(filter, digest),
    enabled,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      const query = paymentJournalFilterQuery(filter).toString()
      const response = await fetchWithAuth(`${PAYMENT_JOURNAL_API}/summary${query ? `?${query}` : ''}`, { signal })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:paymentJournal.summaryFailed'))
      }
      return response.json() as Promise<PaymentJournalSummary>
    },
  })
}

export async function fetchPaymentJournalCsv(filter: PaymentJournalFilter): Promise<Blob> {
  const query = paymentJournalFilterQuery(filter).toString()
  const response = await fetchWithAuth(`${PAYMENT_JOURNAL_API}/export.csv${query ? `?${query}` : ''}`, {
    headers: { Accept: 'text/csv' },
    timeoutMs: EXPORT_REQUEST_TIMEOUT_MS,
  })
  if (!response.ok) {
    await throwHttpError(response, i18n.t('finance:paymentJournal.exportFailed'))
  }
  return response.blob()
}
