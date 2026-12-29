import {
  CancelledError,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

import {
  useScopeContextDigest,
  useScopeContextQuarantined,
  useScopeContextReady,
  useScopeExplicitRefreshRequired,
  useScopeHandshakeBlocking,
} from '@/auth/use-scope-context-digest'
import { retryScopeHandshake } from '@/auth/scope-context-client'
import { infiniteListQueryOptions } from '@/lib/infinite-list-query'
import type { components } from './generated/openapi'
import { fetchCursorListCount, fetchCursorListPage } from './cursor-list-fetch'
import {
  cursorQueryShouldRetry,
  useEpisodeFlags,
  resolveCursorListFailure,
  type CursorRecoveryOutcome,
} from './cursor-recovery'
import { isCursorListApiError, type CursorListApiError } from './cursor-list-api-error'

/** Rows per block. Vehicle stock caps a page at 50, the API's smallest ceiling (ADR-0035). */
export const CURSOR_PAGE_LIMIT = 50

export type CappedListCount = components['schemas']['CappedListCountResponseDto']
type CursorListPage<TRow> = { data: TRow[]; meta: { nextCursor: string | null; hasNextPage: boolean } }
/** One cursor page and the capped count of the same filter, read once (no paging, no recovery): for dashboard widgets. */
export async function fetchCursorPageWithCount<TRow>(
  listUrl: string,
  countUrl: string,
  signal: AbortSignal,
  expectedScopeDigest?: string,
): Promise<{ rows: TRow[]; count: number }> {
  const [page, count] = await Promise.all([
    fetchCursorListPage<TRow>(listUrl, signal, { expectedScopeDigest }),
    fetchCursorListCount<CappedListCount>(countUrl, signal, { expectedScopeDigest }),
  ])
  return { rows: page.data, count: count.count }
}

export type CursorListQueryParams = Record<string, string | readonly string[] | undefined>
type QueryParams = CursorListQueryParams

function restartListFetchSignal(_querySignal: AbortSignal): AbortSignal {
  return new AbortController().signal
}

async function fetchListPageAfterRecovery<TRow>(
  path: string,
  cursorParams: QueryParams,
  _querySignal: AbortSignal,
  expectedScopeDigest?: string,
): Promise<CursorListPage<TRow>> {
  return fetchCursorListPage<TRow>(
    urlOf(path, { ...cursorParams, cursor: undefined }),
    new AbortController().signal,
    { expectedScopeDigest },
  )
}

function urlOf(path: string, params: QueryParams) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') {
      if (value) search.append(key, value)
    } else {
      for (const entry of value ?? []) search.append(key, entry)
    }
  }
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

type RecoveryQueryContext = {
  semanticEpisodeKey: string
  listKey: QueryKey
  countKey: QueryKey
  allowOffsetLatch?: boolean
}

function throwQueryAborted(): never {
  throw new DOMException('Query aborted', 'AbortError')
}

function assertCursorListApiError(error: unknown): asserts error is CursorListApiError {
  if (error instanceof Error && error.message === 'stale_scope_context_response') {
    throw error
  }
  if (!isCursorListApiError(error)) {
    throw error
  }
}

async function recoverCursorListFailure(
  client: QueryClient,
  ctx: RecoveryQueryContext,
  error: CursorListApiError,
): Promise<CursorRecoveryOutcome> {
  return resolveCursorListFailure(client, {
    error,
    semanticKey: ctx.semanticEpisodeKey,
    listKey: ctx.listKey,
    countKey: ctx.countKey,
    allowOffsetLatch: ctx.allowOffsetLatch,
  })
}

function throwCursorRecoveryFailure(outcome: CursorRecoveryOutcome, original: CursorListApiError): never {
  if (outcome.type === 'pass-through' || outcome.type === 'throw') {
    throw outcome.error
  }
  throw original
}

async function fetchCountAfterRecovery(
  countPath: string,
  countParams: QueryParams,
  signal: AbortSignal,
  expectedScopeDigest?: string,
): Promise<CappedListCount> {
  if (signal.aborted) throwQueryAborted()
  const count = await fetchCursorListCount<CappedListCount>(
    urlOf(countPath, countParams),
    restartListFetchSignal(signal),
    { expectedScopeDigest },
  )
  if (signal.aborted) throwQueryAborted()
  return count
}

async function handleListQueryRecovery<TRow>(
  client: QueryClient,
  ctx: RecoveryQueryContext,
  error: unknown,
  restart: () => Promise<CursorListPage<TRow>>,
  pageParam: string | undefined,
): Promise<CursorListPage<TRow>> {
  assertCursorListApiError(error)
  const outcome = await recoverCursorListFailure(client, ctx, error)
  if (outcome.type === 'restart-page-one') {
    if (pageParam !== undefined) {
      const pageOne = await restart()
      // Settle this load-more fetch first (cancel-and-revert ends it idle); a cancel thrown from the query function
      // itself would be recorded as a failed next page under the restarted chain.
      await client.cancelQueries({ queryKey: ctx.listKey, exact: true })
      client.setQueryData(ctx.listKey, { pages: [pageOne], pageParams: [undefined as string | undefined] })
      throw new CancelledError({ revert: true })
    }
    return restart()
  }
  throwCursorRecoveryFailure(outcome, error)
}

async function handleCountQueryRecovery(
  client: QueryClient,
  ctx: RecoveryQueryContext,
  error: unknown,
  restart: () => Promise<CappedListCount>,
): Promise<CappedListCount> {
  assertCursorListApiError(error)
  const outcome = await recoverCursorListFailure(client, ctx, error)
  if (outcome.type === 'restart-page-one') {
    return restart()
  }
  throwCursorRecoveryFailure(outcome, error)
}

async function runListQuery<TRow>(
  client: QueryClient,
  options: {
    path: string
    params: QueryParams
    pageParam: string | undefined
    signal: AbortSignal
    semanticEpisodeKey: string
    listKey: QueryKey
    countKey: QueryKey
    allowOffsetLatch?: boolean
  },
): Promise<CursorListPage<TRow>> {
  const { path, params, pageParam, signal, semanticEpisodeKey, listKey, countKey, allowOffsetLatch } = options
  const queryClient = client
  const cursorParams = {
    pagination: 'cursor',
    limit: String(CURSOR_PAGE_LIMIT),
    ...params,
    cursor: pageParam,
  }

  const recoveryCtx = { semanticEpisodeKey, listKey, countKey, allowOffsetLatch }
  const expectedScopeDigest = typeof listKey.at(-1) === 'string' ? String(listKey.at(-1)) : undefined
  try {
    return await fetchCursorListPage<TRow>(urlOf(path, cursorParams), signal, { expectedScopeDigest })
  } catch (error) {
    return handleListQueryRecovery(
      queryClient,
      recoveryCtx,
      error,
      () => fetchListPageAfterRecovery<TRow>(path, cursorParams, signal, expectedScopeDigest),
      pageParam,
    )
  }
}

async function runCountQuery(
  client: QueryClient,
  options: {
    countPath: string
    countParams: QueryParams
    signal: AbortSignal
    semanticEpisodeKey: string
    listKey: QueryKey
    countKey: QueryKey
    allowOffsetLatch?: boolean
  },
): Promise<CappedListCount> {
  const { countPath, countParams, signal, semanticEpisodeKey, listKey, countKey, allowOffsetLatch } = options
  const recoveryCtx = { semanticEpisodeKey, listKey, countKey, allowOffsetLatch }
  const expectedScopeDigest = typeof countKey.at(-1) === 'string' ? String(countKey.at(-1)) : undefined
  try {
    return await fetchCursorListCount<CappedListCount>(urlOf(countPath, countParams), signal, { expectedScopeDigest })
  } catch (error) {
    return handleCountQueryRecovery(client, recoveryCtx, error, () =>
      fetchCountAfterRecovery(countPath, countParams, signal, expectedScopeDigest),
    )
  }
}

type CursorListOptions = {
  enabled: boolean
  allowOffsetLatch?: boolean
  /** How long the loaded blocks stay cached after the list is left (default: the query client's). */
  gcTime?: number
  /** List endpoint and its separate capped-count endpoint (ADR-0035 §5). */
  path: string
  countPath: string
  /** Stable semantic key for the episode budget (filters + sort), without the scope digest. */
  semanticEpisodeKey: string
  /** The list key carries filters and sort (a change restarts the chain); the count key carries the filters only. */
  listKey: QueryKey
  countKey: QueryKey
  params: QueryParams
  countParams: QueryParams
}

type RetryableQuery = { isError: boolean; error: unknown; refetch: () => Promise<unknown> }

function cursorFetchErrorMessage(error: unknown, t: TFunction<['common', 'errors']>): string | undefined {
  if (!isCursorListApiError(error)) return undefined
  if (error.code === 'CUSTOM_FIELD_FILTER_INVALID') return t('errors:codes.CUSTOM_FIELD_FILTER_INVALID')
  if (error.code === 'LIST_CURSOR_SORT_UNSUPPORTED') return t('errors:codes.LIST_CURSOR_SORT_UNSUPPORTED')
  return undefined
}

/** An auth-blocked list (401/403) surfaces an error state without retry controls; a scope-blocked list (quarantine,
 * pending explicit refresh) keeps isError=false so "Liste aktualisieren" is shown instead. */
function retryControls(
  list: RetryableQuery & { isFetchNextPageError: boolean },
  count: RetryableQuery,
  gate: { retryBlocked: boolean; authBlocked: boolean; authErrorStatus: number | null; scopeFailed: boolean },
  t: TFunction<['common', 'errors']>,
) {
  if (gate.scopeFailed) {
    return {
      isError: true,
      onRetry: () => void retryScopeHandshake(),
      isCountError: false,
      retryCount: undefined,
      fetchErrorMessage: t('common:dataTable.loading.scopeFailed'),
    }
  }
  if (gate.authBlocked) {
    const fetchErrorMessage =
      gate.authErrorStatus === 403
        ? t('common:dataTable.loading.noPermission')
        : gate.authErrorStatus === 401
          ? t('errors:codes.HTTP_401')
          : undefined
    return { isError: true, onRetry: undefined, isCountError: false, retryCount: undefined, fetchErrorMessage }
  }
  if (gate.retryBlocked) {
    return { isError: false, onRetry: undefined, isCountError: false, retryCount: undefined, fetchErrorMessage: undefined }
  }
  return {
    isError: list.isError && !list.isFetchNextPageError,
    onRetry: () => void list.refetch(),
    isCountError: count.isError,
    retryCount: () => void count.refetch(),
    fetchErrorMessage: cursorFetchErrorMessage(list.error, t),
  }
}

/** Before the first handshake, and while quarantined, the rows are not an empty result: keep the skeleton. A failed
 * first handshake ends the wait with an error state instead. */
function scopeWaitState(input: { enabled: boolean; scopeBlocked: boolean; scopeReady: boolean; quarantined: boolean }) {
  const { enabled, scopeBlocked, scopeReady, quarantined } = input
  return {
    scopeFailed: enabled && scopeBlocked,
    waitingForScope: enabled && !scopeBlocked && (!scopeReady || quarantined),
  }
}

/** What the scope client and the recovery episode allow this list to fetch and show. */
function useCursorListGate(semanticEpisodeKey: string, enabled: boolean) {
  const scopeReady = useScopeContextReady()
  const quarantined = useScopeContextQuarantined()
  const scopeBlocked = useScopeHandshakeBlocking()
  const explicitRefreshRequired = useScopeExplicitRefreshRequired()
  const { offsetLatched: offsetLatch, authBlocked, authErrorStatus } = useEpisodeFlags(semanticEpisodeKey)
  const hidden = quarantined || authBlocked
  return {
    offsetLatch,
    hidden,
    authBlocked,
    authErrorStatus,
    ...scopeWaitState({ enabled, scopeBlocked, scopeReady, quarantined }),
    /** No retry controls: a retry would resend the same request. */
    retryBlocked: hidden || explicitRefreshRequired,
    queryEnabled: enabled && scopeReady && !offsetLatch && !hidden,
  }
}

/** Keeps the previous rows as placeholder only within one scope digest. */
function placeholderWithinDigest<TData>(scopedListKey: QueryKey) {
  return (previousData: TData | undefined, previousQuery: { queryKey: QueryKey } | undefined) =>
    previousQuery?.queryKey.at(-1) === scopedListKey.at(-1) ? previousData : undefined
}

function scopeScopedKey(base: QueryKey, digest: string | undefined): QueryKey {
  if (!digest) return base
  return [...base, digest] as const
}

/**
 * Cursor-paged list plus capped count for a migrated ADR-0035 DataTable. `tableProps` spreads onto `<DataTable>`;
 * with `enabled: false` (offset mode) nothing is requested and the offset hook of the page stays in charge.
 */
export function useCursorList<TRow extends { id: string }>({
  enabled,
  allowOffsetLatch,
  path,
  countPath,
  semanticEpisodeKey,
  listKey,
  countKey,
  params,
  countParams,
  gcTime,
}: CursorListOptions) {
  const { t } = useTranslation(['common', 'errors'])
  const queryClient = useQueryClient()
  const digest = useScopeContextDigest()
  const gate = useCursorListGate(semanticEpisodeKey, enabled)
  const queryEnabled = gate.queryEnabled
  const scopedListKey = useMemo(() => scopeScopedKey(listKey, digest), [digest, listKey])
  const scopedCountKey = useMemo(() => scopeScopedKey(countKey, digest), [digest, countKey])

  const list = useInfiniteQuery<
    CursorListPage<TRow>,
    Error,
    InfiniteData<CursorListPage<TRow>, string | undefined>,
    QueryKey,
    string | undefined
  >({
    ...infiniteListQueryOptions(scopedCountKey),
    queryKey: scopedListKey,
    enabled: queryEnabled,
    gcTime,
    placeholderData: placeholderWithinDigest<InfiniteData<CursorListPage<TRow>, string | undefined>>(scopedListKey),
    initialPageParam: undefined as string | undefined,
    retry: cursorQueryShouldRetry,
    queryFn: ({ pageParam, signal }) =>
      runListQuery<TRow>(queryClient, {
        path,
        params,
        pageParam,
        signal,
        semanticEpisodeKey,
        listKey: scopedListKey,
        countKey: scopedCountKey,
        allowOffsetLatch,
      }),
    getNextPageParam: (lastPage) => lastPage.meta.nextCursor ?? undefined,
  })

  const count = useQuery({
    queryKey: scopedCountKey,
    enabled: queryEnabled,
    gcTime,
    staleTime: 'static',
    retry: cursorQueryShouldRetry,
    queryFn: ({ signal }) =>
      runCountQuery(queryClient, {
        countPath,
        countParams,
        signal,
        semanticEpisodeKey,
        listKey: scopedListKey,
        countKey: scopedCountKey,
        allowOffsetLatch,
      }),
  })

  const rows = useMemo(
    () => (gate.hidden ? [] : (list.data?.pages.flatMap((page) => page.data) ?? [])),
    [list.data, gate.hidden],
  )
  const isListPending = enabled && !gate.offsetLatch && !gate.hidden && list.isPending
  const retry = retryControls(list, count, gate, t)
  const tableProps = {
    isLoading: isListPending || list.isLoading || gate.waitingForScope,
    isFetching: list.isFetching,
    isPlaceholderData: list.isPlaceholderData,
    isError: retry.isError,
    onRetry: retry.onRetry,
    fetchErrorMessage: retry.fetchErrorMessage,
    hasUsableData: rows.length > 0,
    scopeOffsetLatch: gate.offsetLatch,
    infinite: {
      queryKey: scopedListKey,
      hasNextPage: list.hasNextPage,
      isFetchingNextPage: list.isFetchingNextPage,
      isFetchNextPageError: list.isFetchNextPageError,
      fetchNextPage: list.fetchNextPage,
      totalCount: gate.hidden ? undefined : count.data,
      isCountError: retry.isCountError,
      retryCount: retry.retryCount,
    },
  }
  return { rows, dataUpdatedAt: list.dataUpdatedAt, tableProps }
}
