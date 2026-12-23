import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ListChecks, Undo2 } from 'lucide-react'
import {
  postBankConfirm,
  postBankUndo,
  refreshAfterBankBatch,
  useBankMatchOverview,
  type BankMatchOverviewItem,
  type BankMatchQuality,
  type BankTransactionFilters,
} from '@/api/useBankReconciliation'
import { useScopeContextDigest } from '@/auth/use-scope-context-digest'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'

/** An overview item with its unambiguous invoice: what can be booked in bulk. */
export type BankBulkItem = BankMatchOverviewItem & { match: NonNullable<BankMatchOverviewItem['match']> }

export type BankBulkResult = {
  item: BankBulkItem
  state: 'booked' | 'undone' | 'failed'
  /** Version of the booked transaction, needed to undo it. */
  version?: number
  error?: string
}

const NO_ITEMS: readonly BankMatchOverviewItem[] = []

function isBulkItem(item: BankMatchOverviewItem): item is BankBulkItem {
  return item.quality === 'UNAMBIGUOUS' && item.match !== null
}

/** Books each payment on its own, so one failure does not stop the others. */
async function bookEach(items: readonly BankBulkItem[], fallback: string): Promise<BankBulkResult[]> {
  const results: BankBulkResult[] = []
  for (const item of items) {
    try {
      const done = await postBankConfirm({
        transactionId: item.transactionId,
        expectedVersion: item.version,
        allocations: [{ invoiceId: item.match.invoiceId, amount: item.amount }],
        source: 'RULES',
      })
      results.push({ item, state: 'booked', version: done.version })
    } catch (error: unknown) {
      results.push({ item, state: 'failed', error: getErrorMessage(error, fallback) })
    }
  }
  return results
}

/** Undoes every booked row; a row that cannot be undone stays booked and says why. */
async function undoEach(results: readonly BankBulkResult[], fallback: string): Promise<BankBulkResult[]> {
  const next: BankBulkResult[] = []
  for (const result of results) {
    if (result.state !== 'booked') {
      next.push(result)
      continue
    }
    try {
      await postBankUndo({ transactionId: result.item.transactionId, expectedVersion: result.version! })
      next.push({ item: result.item, state: 'undone' })
    } catch (error: unknown) {
      next.push({ ...result, error: getErrorMessage(error, fallback) })
    }
  }
  return next
}

/** Runs a batch once at a time and refreshes the lists afterwards. */
function useBankBatch() {
  const { t } = useTranslation('finance')
  const queryClient = useQueryClient()
  const scopeDigest = useScopeContextDigest()
  const [results, setResults] = useState<BankBulkResult[] | null>(null)
  const [busy, setBusy] = useState<'booking' | 'undoing' | null>(null)
  const running = useRef(false)

  const run = useCallback(
    async (kind: 'booking' | 'undoing', work: () => Promise<BankBulkResult[]>) => {
      if (running.current) return
      running.current = true
      setBusy(kind)
      try {
        const next = await work()
        setResults(next)
        await refreshAfterBankBatch(
          queryClient,
          scopeDigest,
          next.map(({ item, error }) => ({ transactionId: item.transactionId, refused: error !== undefined })),
        )
      } finally {
        running.current = false
        setBusy(null)
      }
    },
    [queryClient, scopeDigest],
  )

  const book = useCallback(
    (items: readonly BankBulkItem[]) =>
      run('booking', () => bookEach(items, t('bankReconciliation.toast.confirmFailed'))),
    [run, t],
  )
  const undoAll = useCallback(
    () => run('undoing', () => undoEach(results ?? [], t('bankReconciliation.toast.undoFailed'))),
    [results, run, t],
  )

  return { results, setResults, busy, book, undoAll }
}

/**
 * AUT-2924: match quality of the open payments, the review dialog for the unambiguous ones and the
 * joint undo of what the last bulk booking booked. Nothing is booked before the dialog is confirmed.
 */
export function useBankBulkMatch(params: {
  filters: BankTransactionFilters
  match: BankMatchQuality | ''
  enabled: boolean
  canManage: boolean
}) {
  const { filters, match, enabled, canManage } = params
  const { t } = useTranslation('finance')
  const listFilters = useMemo(
    () => (enabled && match ? { ...filters, match } : filters),
    [enabled, filters, match],
  )
  const items = useBankMatchOverview(filters, enabled).data?.data ?? NO_ITEMS
  const qualities = useMemo(
    () => new Map(enabled ? items.map((item) => [item.transactionId, item.quality]) : []),
    [enabled, items],
  )
  const candidates = useMemo(() => items.filter(isBulkItem), [items])

  const { results, setResults, busy, book, undoAll } = useBankBatch()
  // The rows shown in the dialog are frozen on open: a background refresh never changes what gets booked.
  const [reviewed, setReviewed] = useState<BankBulkItem[]>([])
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpen] = useState(false)
  const selected = useMemo(
    () => reviewed.filter((item) => !excluded.has(item.transactionId)),
    [excluded, reviewed],
  )
  const bookedCount = results?.filter((result) => result.state === 'booked').length ?? 0

  const review = useCallback(() => {
    if (!canManage || busy || candidates.length === 0) return
    setReviewed(candidates)
    setExcluded(new Set())
    setResults(null)
    setOpen(true)
  }, [busy, canManage, candidates, setResults])
  const toggle = useCallback(
    (transactionId: string) =>
      setExcluded((current) => {
        const next = new Set(current)
        if (!next.delete(transactionId)) next.add(transactionId)
        return next
      }),
    [],
  )
  const changeOpen = useCallback(
    (next: boolean) => {
      if (!busy) setOpen(next)
    },
    [busy],
  )
  const showResults = useCallback(() => setOpen(true), [])
  const undoBatch = useCallback(() => {
    setOpen(true)
    void undoAll()
  }, [undoAll])

  const reviewable = canManage && candidates.length > 0
  const paletteItems = useMemo(
    () => [
      ...(reviewable
        ? [{ id: ENTITY_ACTION_IDS.bankTransactionReviewMatches, label: t('bankReconciliation.bulk.review'), description: '', icon: ListChecks, onSelect: review }]
        : []),
      ...(bookedCount > 0
        ? [{ id: ENTITY_ACTION_IDS.bankTransactionUndoBatch, label: t('bankReconciliation.bulk.undoAll'), description: '', icon: Undo2, onSelect: undoBatch }]
        : []),
    ],
    [bookedCount, review, reviewable, t, undoBatch],
  )

  return {
    listFilters,
    qualities,
    total: items.length,
    unambiguousCount: candidates.length,
    canReview: reviewable,
    review,
    reviewed,
    selected,
    toggle,
    open,
    changeOpen,
    showResults,
    results,
    busy,
    bookedCount,
    book: () => void book(selected),
    undoBatch,
    paletteItems,
  }
}

export type BankBulkMatch = ReturnType<typeof useBankBulkMatch>
