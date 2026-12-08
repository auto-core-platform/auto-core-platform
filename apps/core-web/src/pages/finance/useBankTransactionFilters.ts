import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useBankTransactionSummary, type BankTransactionFilters } from '@/api/useBankReconciliation'

const SEARCH_DEBOUNCE_MS = 300
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const readDate = (raw: string | null) => (raw && ISO_DATE.test(raw) ? raw : '')

/** Search and booking date filters of the bank list, kept in the URL (`q`, `from`, `to`). */
export function useBankTransactionFilters() {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQuery = searchParams.get('q') ?? ''
  const [draft, setDraft] = useState(urlQuery)

  const patchParams = useCallback(
    (patch: Record<string, string>) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value)
            else next.delete(key)
          }
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  useEffect(() => {
    if (draft.trim() === urlQuery) return
    const timer = window.setTimeout(() => patchParams({ q: draft.trim() }), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [draft, patchParams, urlQuery])

  const dateFrom = readDate(searchParams.get('from'))
  const dateTo = readDate(searchParams.get('to'))
  const filters = useMemo<BankTransactionFilters>(
    () => ({ q: urlQuery, dateFrom, dateTo }),
    [urlQuery, dateFrom, dateTo],
  )

  const setPeriod = useCallback(
    (period: { dateFrom: string; dateTo: string }) => patchParams({ from: period.dateFrom, to: period.dateTo }),
    [patchParams],
  )
  const clear = useCallback(() => {
    setDraft('')
    patchParams({ q: '', from: '', to: '' })
  }, [patchParams])

  return {
    filters,
    searchDraft: draft,
    setSearchDraft: setDraft,
    setPeriod,
    clear,
    hasFilters: Boolean(urlQuery || dateFrom || dateTo),
  }
}

/** Filters plus the tab counts and open sum that follow them. */
export function useBankFilteredSummary() {
  const filterState = useBankTransactionFilters()
  const summaryQuery = useBankTransactionSummary(filterState.filters)
  return { filterState, summary: summaryQuery.data }
}
