import { useEffect, useMemo, useRef } from 'react'
import { type InfiniteData, type QueryClient, hashKey, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useScopeContextDigest } from '@/auth/use-scope-context-digest'
import { getErrorMessageFromResponse, getHttpErrorStatus, throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { cancelInfiniteList, infiniteListQueryOptions, refreshInfiniteList } from '@/lib/infinite-list-query'
import { fetchWithAuth } from './client'
import { refreshReceivables } from '@/api/receivables-refresh'
import { throwApiResponseError } from './api-error'
import type { components } from './generated/openapi'

export type BankTransactionItem = components['schemas']['BankTransactionItemDto']
export type ListBankTransactionsResponse = components['schemas']['ListBankTransactionsResponseDto']
export type BankSuggestion = components['schemas']['BankSuggestionDto']
export type BankReferencedInvoice = components['schemas']['BankReferencedInvoiceDto']
export type BankRecordedTransfer = components['schemas']['BankRecordedTransferDto']
export type BankSuggestionsResponse = components['schemas']['BankSuggestionsDto']
export type BankLegacyOpenItem = components['schemas']['BankSuggestionsDto']['legacyOpenItems'][number]
export type BankReturnSuggestion = components['schemas']['BankReturnSuggestionsDto']['data'][number]
export type BankCandidate = components['schemas']['BankCandidatesDto']['data'][number]
export type BankTransactionActionResult = components['schemas']['BankTransactionActionDto']
export type BankStatementImportResponse = components['schemas']['BankStatementImportResponseDto']
export type BankTransactionAllocation = components['schemas']['BankTransactionAllocationDto']
export type BankImportAccount = components['schemas']['BankImportAccountDto']
export type BankStatementImportItem = components['schemas']['BankStatementImportItemDto']
export type ListBankStatementImportsResponse = components['schemas']['ListBankStatementImportsResponseDto']
export type BankTransactionStatus = components['schemas']['BankTransactionStatus']
export type BankTransactionSummary = components['schemas']['BankTransactionSummaryDto']
export type BankMatchOverviewItem = components['schemas']['BankMatchOverviewDto']['data'][number]
export type BankMatchQuality = BankMatchOverviewItem['quality']

/** Search and booking date filters shared by the list and its summary. */
/** `iban` narrows the list to one receiving account (AUT-2922); empty = all accounts. */
export type BankTransactionFilters = {
  q: string
  dateFrom: string
  dateTo: string
  iban: string
  /** Deep link to one transaction (AUT-2931). */
  tx?: string
  /** Match quality of the open list only (AUT-2924). */
  match?: BankMatchQuality | ''
}
export const NO_BANK_FILTERS: BankTransactionFilters = { q: '', dateFrom: '', dateTo: '', iban: '' }

function filterParams(filters: BankTransactionFilters, params = new URLSearchParams()) {
  if (filters.q.trim()) params.set('q', filters.q.trim())
  if (filters.dateFrom) params.set('dateFrom', filters.dateFrom)
  if (filters.dateTo) params.set('dateTo', filters.dateTo)
  if (filters.iban) params.set('receiving_iban', filters.iban)
  if (filters.match) params.set('match', filters.match)
  if (filters.tx) params.set('transaction_id', filters.tx)
  return params
}

export type BankTransactionDirection = 'CREDIT' | 'DEBIT'

/** The Ignored tab lists manually ignored credits; debits skipped on import are a separate view. */
function listDirection(
  status: BankTransactionStatus,
  direction?: BankTransactionDirection,
): BankTransactionDirection | undefined {
  return status === 'IGNORED' ? (direction ?? 'CREDIT') : undefined
}

export function bankRemainder(tx: BankTransactionItem): number {
  return Number(tx.unallocated_amount)
}

/** A credit still needs work when nothing or only part of it is allocated; a return debit is settled against a payment instead. */
export function isOpenBankTransaction(tx: BankTransactionItem | null): boolean {
  if (!tx || tx.is_return_debit) return false
  return tx.status === 'UNMATCHED' || (tx.status === 'MATCHED' && bankRemainder(tx) > 0)
}

export function isPartiallyAllocated(tx: BankTransactionItem): boolean {
  return tx.status === 'MATCHED' && bankRemainder(tx) > 0
}

export const bankReconciliationKeys = {
  all: ['bank-reconciliation'] as const,
  /** Prefix of every filter variant of one status list. */
  transactionsPrefix: (scopeDigest: string | undefined, status: BankTransactionStatus = 'UNMATCHED') =>
    [...bankReconciliationKeys.all, 'transactions', status, scopeDigest ?? 'default'] as const,
  transactions: (
    scopeDigest: string | undefined,
    status: BankTransactionStatus = 'UNMATCHED',
    filters: BankTransactionFilters = NO_BANK_FILTERS,
    direction?: BankTransactionDirection,
  ) =>
    [
      ...bankReconciliationKeys.transactionsPrefix(scopeDigest, status),
      listDirection(status, direction) ?? 'ALL',
      filters,
    ] as const,
  summaryAll: ['bank-reconciliation', 'summary'] as const,
  summary: (scopeDigest: string | undefined, filters: BankTransactionFilters = NO_BANK_FILTERS) =>
    [...bankReconciliationKeys.summaryAll, scopeDigest ?? 'default', filters] as const,
  matchOverviewAll: ['bank-reconciliation', 'match-overview'] as const,
  matchOverview: (scopeDigest: string | undefined, filters: BankTransactionFilters = NO_BANK_FILTERS) =>
    [...bankReconciliationKeys.matchOverviewAll, scopeDigest ?? 'default', filters] as const,
  customerOrders: (customerId: string | undefined) => [...bankReconciliationKeys.all, 'customer-orders', customerId ?? 'none'] as const,
  ignoreRules: () => [...bankReconciliationKeys.all, 'ignore-rules'] as const,
  importAccountsAll: () => [...bankReconciliationKeys.all, 'import-accounts'] as const,
  importHistoryAll: () => [...bankReconciliationKeys.all, 'import-history'] as const,
  importAccounts: (scopeDigest: string | undefined) =>
    [...bankReconciliationKeys.all, 'import-accounts', scopeDigest ?? 'default'] as const,
  importHistory: (scopeDigest: string | undefined, iban: string | null) =>
    [...bankReconciliationKeys.all, 'import-history', iban ?? 'none', scopeDigest ?? 'default'] as const,
  suggestions: (scopeDigest: string | undefined, transactionId: string | null) =>
    [...bankReconciliationKeys.all, 'suggestions', transactionId ?? 'none', scopeDigest ?? 'default'] as const,
  returnSuggestions: (scopeDigest: string | undefined, transactionId: string | null) =>
    [...bankReconciliationKeys.all, 'return-suggestions', transactionId ?? 'none', scopeDigest ?? 'default'] as const,
  collectiveAll: () => [...bankReconciliationKeys.all, 'collective'] as const,
  collective: (scopeDigest: string | undefined, transactionId: string, vendorId: string | null) =>
    [...bankReconciliationKeys.collectiveAll(), transactionId, vendorId ?? 'suggested', scopeDigest ?? 'default'] as const,
  candidates: (scopeDigest: string | undefined, transactionId: string | null, query: string) =>
    [...bankReconciliationKeys.all, 'candidates', transactionId ?? 'none', query, scopeDigest ?? 'default'] as const,
}

function removeTransactionFromUnmatchedCache(
  queryClient: QueryClient,
  scopeDigest: string | undefined,
  transactionId: string,
) {
  queryClient.setQueriesData<InfiniteData<ListBankTransactionsResponse>>(
    { queryKey: bankReconciliationKeys.transactionsPrefix(scopeDigest, 'UNMATCHED') },
    (old) => {
      if (!old) return old
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          data: page.data.filter((tx) => tx.id !== transactionId),
        })),
      }
    },
  )
}

/** Refreshes every cached filter variant of a status list and the tab summary. */
async function refreshBankTransactions(
  queryClient: QueryClient,
  scopeDigest: string | undefined,
  status: BankTransactionStatus,
) {
  const cached = queryClient.getQueryCache().findAll({
    queryKey: bankReconciliationKeys.transactionsPrefix(scopeDigest, status),
  })
  await Promise.all([
    ...cached.map((query) => refreshInfiniteList(queryClient, query.queryKey)),
    queryClient.invalidateQueries({ queryKey: bankReconciliationKeys.summaryAll }, { cancelRefetch: false }),
    queryClient.invalidateQueries({ queryKey: bankReconciliationKeys.matchOverviewAll }, { cancelRefetch: false }),
  ])
}

/** One refresh after a whole batch of confirmations or undos (AUT-2924). */
export async function refreshAfterBankBatch(
  queryClient: QueryClient,
  scopeDigest: string | undefined,
  rows: readonly { transactionId: string; refused: boolean }[],
) {
  refreshReceivables(queryClient)
  for (const { transactionId, refused } of rows) {
    // A refused row stays listed and reloads now; the others leave the list and reload when opened again.
    void queryClient.invalidateQueries(
      {
        queryKey: bankReconciliationKeys.suggestions(scopeDigest, transactionId),
        exact: true,
        refetchType: refused ? 'active' : 'none',
      },
      { cancelRefetch: false },
    )
  }
  await Promise.all([
    refreshBankTransactions(queryClient, scopeDigest, 'UNMATCHED'),
    refreshBankTransactions(queryClient, scopeDigest, 'MATCHED'),
  ])
}

/** How safe the best hit of every open payment is, for the same filters as the list. */
export function useBankMatchOverview(filters: BankTransactionFilters, enabled: boolean) {
  const scopeDigest = useScopeContextDigest()

  return useQuery({
    queryKey: bankReconciliationKeys.matchOverview(scopeDigest, filters),
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/match-overview?${filterParams(filters).toString()}`,
        { signal },
      )
      return parseJsonOrThrow<components['schemas']['BankMatchOverviewDto']>(
        response,
        i18n.t('finance:bankReconciliation.loadFailed'),
      )
    },
  })
}

function dropTransactionAndSuggestions(
  queryClient: QueryClient,
  scopeDigest: string | undefined,
  transactionId: string,
) {
  removeTransactionFromUnmatchedCache(queryClient, scopeDigest, transactionId)
  queryClient.removeQueries({
    queryKey: bankReconciliationKeys.suggestions(scopeDigest, transactionId),
    exact: true,
  })
}

/** A 409 means another user already handled the transaction: reload list, counters and suggestions (AUT-2910). */
function reloadAfterConflict(
  queryClient: QueryClient,
  scopeDigest: string | undefined,
  transactionId: string,
  error: unknown,
) {
  if (getHttpErrorStatus(error) !== 409) return
  // Fire and forget: the conflict toast must not wait for the reload, and a failing reload must not replace the 409.
  void Promise.all([
    refreshBankTransactions(queryClient, scopeDigest, 'UNMATCHED'),
    refreshBankTransactions(queryClient, scopeDigest, 'MATCHED'),
    refreshBankTransactions(queryClient, scopeDigest, 'IGNORED'),
    queryClient.invalidateQueries({
      queryKey: bankReconciliationKeys.suggestions(scopeDigest, transactionId),
      exact: true,
    }),
  ]).catch(() => undefined)
}

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (!response.ok) {
    throw new Error(await getErrorMessageFromResponse(response, fallbackMessage))
  }
  return (await response.json()) as T
}

export function useBankTransactionSummary(filters: BankTransactionFilters, enabled = true) {
  const scopeDigest = useScopeContextDigest()

  return useQuery<BankTransactionSummary>({
    queryKey: bankReconciliationKeys.summary(scopeDigest, filters),
    enabled,
    placeholderData: (previous) => previous,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/summary?${filterParams(filters).toString()}`,
        { signal },
      )
      return parseJsonOrThrow<BankTransactionSummary>(
        response,
        i18n.t('finance:bankReconciliation.loadFailed'),
      )
    },
  })
}

/** The key of the open transaction list; the page uses it for the "Liste aktualisieren" offer after a realtime event. */
export function useBankTransactionsKey(
  status: BankTransactionStatus = 'UNMATCHED',
  filters: BankTransactionFilters = NO_BANK_FILTERS,
  direction?: BankTransactionDirection,
) {
  const scopeDigest = useScopeContextDigest()
  return useMemo(
    () => bankReconciliationKeys.transactions(scopeDigest, status, filters, direction),
    [scopeDigest, status, filters, direction],
  )
}

export function useBankTransactions(
  status: BankTransactionStatus = 'UNMATCHED',
  filters: BankTransactionFilters = NO_BANK_FILTERS,
  enabled = true,
  direction?: BankTransactionDirection,
) {
  const queryClient = useQueryClient()
  const queryKey = useBankTransactionsKey(status, filters, direction)
  const previousKeyRef = useRef(queryKey)

  useEffect(() => {
    const previous = previousKeyRef.current
    previousKeyRef.current = queryKey
    if (!enabled || hashKey(previous) === hashKey(queryKey)) return
    void cancelInfiniteList(queryClient, previous)
    if (queryClient.getQueryCache().find({ queryKey, exact: true })?.state.data !== undefined) {
      void refreshInfiniteList(queryClient, queryKey, { withCount: false }).catch(() => undefined)
    }
  }, [enabled, queryClient, queryKey])

  return useInfiniteQuery({
    ...infiniteListQueryOptions(),
    placeholderData: undefined,
    queryKey,
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = filterParams(filters, new URLSearchParams({ status, limit: '50' }))
      if (status === 'UNMATCHED') {
        params.set('includePartial', 'true')
      }
      const listedDirection = listDirection(status, direction)
      if (listedDirection) {
        params.set('direction', listedDirection)
      }
      if (pageParam) {
        params.set('cursor', pageParam)
      }
      const response = await fetchWithAuth(`/api/bank-reconciliation/transactions?${params.toString()}`, {
        signal,
      })
      return parseJsonOrThrow<ListBankTransactionsResponse>(
        response,
        i18n.t('finance:bankReconciliation.loadFailed'),
      )
    },
    getNextPageParam: (lastPage) => lastPage.meta.nextCursor ?? undefined,
  })
}

export function useBankImportAccounts() {
  const scopeDigest = useScopeContextDigest()

  return useQuery({
    queryKey: bankReconciliationKeys.importAccounts(scopeDigest),
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth('/api/bank-reconciliation/imports/accounts', { signal })
      return parseJsonOrThrow<components['schemas']['BankImportAccountsResponseDto']>(
        response,
        i18n.t('finance:bankReconciliation.imports.loadFailed'),
      )
    },
  })
}

/** IBANs of all accounts that have imported statements, sorted; the list shows account filter and column from two on. */
export function useBankAccountIbans(): string[] {
  const { data } = useBankImportAccounts()
  return useMemo(() => (data?.data ?? []).map((account) => account.receiving_iban), [data])
}

export function useBankImportHistory(iban: string | null) {
  const scopeDigest = useScopeContextDigest()

  return useInfiniteQuery({
    queryKey: bankReconciliationKeys.importHistory(scopeDigest, iban),
    enabled: Boolean(iban),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: '20', receiving_iban: iban ?? '' })
      if (pageParam) params.set('cursor', pageParam)
      const response = await fetchWithAuth(`/api/bank-reconciliation/imports?${params.toString()}`, { signal })
      return parseJsonOrThrow<ListBankStatementImportsResponse>(
        response,
        i18n.t('finance:bankReconciliation.imports.loadFailed'),
      )
    },
    getNextPageParam: (lastPage) => lastPage.meta.nextCursor ?? undefined,
  })
}

export function useBankTransactionSuggestions(transactionId: string | null) {
  const scopeDigest = useScopeContextDigest()

  return useQuery({
    queryKey: bankReconciliationKeys.suggestions(scopeDigest, transactionId),
    enabled: Boolean(transactionId),
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/${transactionId}/suggestions`,
        { signal },
      )
      return parseJsonOrThrow<BankSuggestionsResponse>(
        response,
        i18n.t('finance:bankReconciliation.suggestionsLoadFailed'),
      )
    },
  })
}

/** Payments a returned direct debit may take back (AUT-2912). */
export function useBankReturnSuggestions(transactionId: string | null) {
  const scopeDigest = useScopeContextDigest()

  return useQuery({
    queryKey: bankReconciliationKeys.returnSuggestions(scopeDigest, transactionId),
    enabled: Boolean(transactionId),
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/${transactionId}/return-suggestions`,
        { signal },
      )
      return parseJsonOrThrow<components['schemas']['BankReturnSuggestionsDto']>(
        response,
        i18n.t('finance:bankReconciliation.returnDebit.loadFailed'),
      )
    },
  })
}

export function useBankTransactionCandidates(transactionId: string | null, query: string) {
  const scopeDigest = useScopeContextDigest()
  const term = query.trim()

  return useQuery({
    queryKey: bankReconciliationKeys.candidates(scopeDigest, transactionId, term),
    enabled: Boolean(transactionId) && term.length > 0,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ q: term })
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/${transactionId}/candidates?${params.toString()}`,
        { signal },
      )
      return parseJsonOrThrow<components['schemas']['BankCandidatesDto']>(
        response,
        i18n.t('finance:bankReconciliation.manual.searchFailed'),
      )
    },
  })
}

export function useImportBankStatement() {
  const queryClient = useQueryClient()
  const scopeDigest = useScopeContextDigest()

  return useMutation({
    mutationKey: ['bank-reconciliation', 'import-statement'],
    mutationFn: async (file: File) => {
      const body = new FormData()
      body.append('file', file)
      const response = await fetchWithAuth('/api/bank-reconciliation/imports', {
        method: 'POST',
        body,
      })
      const failedMessage = i18n.t('finance:bankReconciliation.uploadFailed')
      if (!response.ok) return throwApiResponseError(response, failedMessage)
      return parseJsonOrThrow<BankStatementImportResponse>(response, failedMessage)
    },
    onSuccess: async () => {
      await Promise.all([
        refreshBankTransactions(queryClient, scopeDigest, 'UNMATCHED'),
        queryClient.invalidateQueries({ queryKey: bankReconciliationKeys.importAccountsAll() }),
        queryClient.invalidateQueries({ queryKey: bankReconciliationKeys.importHistoryAll() }),
      ])
    },
  })
}

type ConfirmWriteOff = { invoiceId: string; reason: 'SKONTO' | 'SMALL_AMOUNT' }

function withWriteOff(allocations: { invoiceId: string; amount: string }[], writeOff?: ConfirmWriteOff) {
  return allocations.map((allocation) =>
    allocation.invoiceId === writeOff?.invoiceId ? { ...allocation, writeOff: writeOff.reason } : allocation,
  )
}

function confirmSelection(input: {
  invoiceId?: string
  amount?: string
  allocations?: { invoiceId: string; amount: string }[]
  writeOff?: ConfirmWriteOff
}) {
  if (input.allocations) return { allocations: withWriteOff(input.allocations, input.writeOff) }
  if (input.amount && input.invoiceId) {
    return { allocations: withWriteOff([{ invoiceId: input.invoiceId, amount: input.amount }], input.writeOff) }
  }
  return { invoiceId: input.invoiceId, writeOff: input.writeOff?.reason }
}

export async function postBankConfirm(input: {
  transactionId: string
  expectedVersion: number
  invoiceId?: string
  /** Manual amount (EUR, 2 decimals); without it the API allocates the maximum possible amount. */
  amount?: string
  /** Several invoices in one atomic request; takes precedence over invoiceId. */
  allocations?: { invoiceId: string; amount: string }[]
  /** Deliberate second booking although the invoice holds a recorded transfer of the same amount (AUT-2913). */
  acknowledgeRecordedTransfer?: boolean
  /** Write off the rest of one of these invoices in the same step (AUT-2915). */
  writeOff?: ConfirmWriteOff
  /** Why a bill marked "do not pay" is booked as paid (AUT-4911). */
  holdNote?: string
  /** `RULES` marks a bulk booking of unambiguous matches in the audit log. */
  source?: 'MANUAL' | 'RULES'
}) {
  const response = await fetchWithAuth(`/api/bank-reconciliation/transactions/${input.transactionId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: input.expectedVersion,
      ...confirmSelection(input),
      ...(input.acknowledgeRecordedTransfer ? { acknowledgeRecordedTransfer: true } : {}),
      ...(input.holdNote ? { holdNote: input.holdNote } : {}),
      source: input.source ?? 'MANUAL',
    }),
  })
  // HttpError keeps the code and params, so the toast can name the lock date (AUT-2907).
  if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.toast.confirmFailed'))
  return (await response.json()) as BankTransactionActionResult
}

export function useConfirmBankTransaction() {
  const queryClient = useQueryClient()
  const scopeDigest = useScopeContextDigest()

  return useMutation({
    mutationKey: ['bank-reconciliation', 'confirm'],
    mutationFn: postBankConfirm,
    onSuccess: async (data, variables) => {
      refreshReceivables(queryClient)
      if (Number(data.unallocatedAmount) > 0) {
        await Promise.all([
          refreshBankTransactions(queryClient, scopeDigest, 'UNMATCHED'),
          queryClient.invalidateQueries({
            queryKey: bankReconciliationKeys.suggestions(scopeDigest, variables.transactionId),
            exact: true,
          }),
        ])
      } else {
        dropTransactionAndSuggestions(queryClient, scopeDigest, variables.transactionId)
      }
      await refreshBankTransactions(queryClient, scopeDigest, 'MATCHED')
    },
    onError: (error, variables) => reloadAfterConflict(queryClient, scopeDigest, variables.transactionId, error),
  })
}

/** Connects a transfer recorded by hand to the statement line; nothing is booked again (AUT-2913). */
export function useLinkBankPayment() {
  const queryClient = useQueryClient()
  const scopeDigest = useScopeContextDigest()

  return useMutation({
    mutationKey: ['bank-reconciliation', 'link-payment'],
    mutationFn: async (input: { transactionId: string; expectedVersion: number; paymentId: string }) => {
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/${input.transactionId}/link-payment`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedVersion: input.expectedVersion, paymentId: input.paymentId }),
        },
      )
      if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.recorded.linkFailed'))
      return (await response.json()) as BankTransactionActionResult
    },
    onSuccess: async (_data, variables) => {
      dropTransactionAndSuggestions(queryClient, scopeDigest, variables.transactionId)
      await refreshBankTransactions(queryClient, scopeDigest, 'MATCHED')
    },
  })
}

/** Request and cache handling of an action that moves an open transaction to the ignored tab. */
function useMoveToIgnoredOptions<Input extends { transactionId: string; expectedVersion: number }>(
  action: 'ignore' | 'file-legacy',
  failureKey: 'finance:bankReconciliation.toast.ignoreFailed' | 'finance:bankReconciliation.legacy.fileFailed',
) {
  const queryClient = useQueryClient()
  const scopeDigest = useScopeContextDigest()

  return {
    mutationFn: async ({ transactionId, ...body }: Input) => {
      const response = await fetchWithAuth(`/api/bank-reconciliation/transactions/${transactionId}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) await throwHttpError(response, i18n.t(failureKey))
      return (await response.json()) as BankTransactionActionResult
    },
    onSuccess: async (_data: BankTransactionActionResult, variables: Input) => {
      dropTransactionAndSuggestions(queryClient, scopeDigest, variables.transactionId)
      await refreshBankTransactions(queryClient, scopeDigest, 'IGNORED')
    },
    onError: (error: Error, variables: Input) =>
      reloadAfterConflict(queryClient, scopeDigest, variables.transactionId, error),
  }
}

export function useIgnoreBankTransaction() {
  const options = useMoveToIgnoredOptions<{ transactionId: string; expectedVersion: number; reason: string; remember?: boolean }>(
    'ignore',
    'finance:bankReconciliation.toast.ignoreFailed',
  )
  return useMutation({ mutationKey: ['bank-reconciliation', 'ignore'], ...options })
}

export function useFileBankLegacyItem() {
  const options = useMoveToIgnoredOptions<{ transactionId: string; expectedVersion: number; legacyDocumentId: string }>(
    'file-legacy',
    'finance:bankReconciliation.legacy.fileFailed',
  )
  return useMutation({ mutationKey: ['bank-reconciliation', 'file-legacy'], ...options })
}

export async function postBankUndo(input: {
  transactionId: string
  expectedVersion: number
  allocationId?: string
  reversalDate?: string
}) {
  const response = await fetchWithAuth(`/api/bank-reconciliation/transactions/${input.transactionId}/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: input.expectedVersion,
      ...(input.allocationId ? { allocationId: input.allocationId } : {}),
      ...(input.reversalDate ? { reversalDate: input.reversalDate } : {}),
    }),
  })
  if (!response.ok) {
    await throwHttpError(response, i18n.t('finance:bankReconciliation.toast.undoFailed'))
  }
  return (await response.json()) as BankTransactionActionResult
}

export function useUndoBankTransaction() {
  const queryClient = useQueryClient()
  const scopeDigest = useScopeContextDigest()

  return useMutation({
    mutationKey: ['bank-reconciliation', 'undo'],
    mutationFn: postBankUndo,
    onSuccess: async (_data, variables) => {
      refreshReceivables(queryClient)
      await Promise.all([
        refreshBankTransactions(queryClient, scopeDigest, 'UNMATCHED'),
        refreshBankTransactions(queryClient, scopeDigest, 'MATCHED'),
        refreshBankTransactions(queryClient, scopeDigest, 'IGNORED'),
      ])
      await queryClient.invalidateQueries({
        queryKey: bankReconciliationKeys.suggestions(scopeDigest, variables.transactionId),
        exact: true,
      })
    },
  })
}

/** Confirms a returned direct debit: reopens the invoice and settles the debit and the original credit. */
export function useConfirmBankReturn() {
  const queryClient = useQueryClient()
  const scopeDigest = useScopeContextDigest()

  return useMutation({
    mutationKey: ['bank-reconciliation', 'confirm-return'],
    mutationFn: async (input: { transactionId: string; expectedVersion: number; originalTransactionId: string }) => {
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/${input.transactionId}/confirm-return`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedVersion: input.expectedVersion,
            originalTransactionId: input.originalTransactionId,
          }),
        },
      )
      if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.returnDebit.confirmFailed'))
      return (await response.json()) as BankTransactionActionResult
    },
    onSuccess: async (_data, variables) => {
      refreshReceivables(queryClient)
      dropTransactionAndSuggestions(queryClient, scopeDigest, variables.transactionId)
      queryClient.removeQueries({
        queryKey: bankReconciliationKeys.returnSuggestions(scopeDigest, variables.transactionId),
        exact: true,
      })
      await Promise.all([
        refreshBankTransactions(queryClient, scopeDigest, 'UNMATCHED'),
        refreshBankTransactions(queryClient, scopeDigest, 'MATCHED'),
        refreshBankTransactions(queryClient, scopeDigest, 'IGNORED'),
      ])
    },
  })
}
