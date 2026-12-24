import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useBankTransactionSummary, type BankMatchQuality, type BankTransactionFilters } from '@/api/useBankReconciliation'
import { isCalendarDateInput } from '@/lib/date-utils'

const SEARCH_DEBOUNCE_MS = 300
const MATCH_QUALITIES: readonly BankMatchQuality[] = ['UNAMBIGUOUS', 'REVIEW', 'NONE']
const readMatch = (raw: string | null): BankMatchQuality | '' =>
  MATCH_QUALITIES.find((quality) => quality === raw) ?? ''
const readDate = (raw: string | null) => (raw && isCalendarDateInput(raw) ? raw : '')

/** Search, booking date, account and match quality filters of the bank list, kept in the URL (`q`, `from`, `to`, `iban`, `match`). `tx` is the deep link to one transaction. */
export function useBankTransactionFilters() {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQuery = searchParams.get('q') ?? ''
  const [draft, setDraft] = useState(urlQuery)

  const patchParams = useCallback(
    (patch: Record<string, string>) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          // Changing any filter leaves the deep link to a single transaction (AUT-2931).
          next.delete('tx')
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
  const iban = searchParams.get('iban') ?? ''
  const match = readMatch(searchParams.get('match'))
  const tx = searchParams.get('tx') ?? ''
  const filters = useMemo<BankTransactionFilters>(
    () => ({ q: urlQuery, dateFrom, dateTo, iban, ...(tx ? { tx } : {}) }),
    [urlQuery, dateFrom, dateTo, iban, tx],
  )

  const setPeriod = useCallback(
    (period: { dateFrom: string; dateTo: string }) => patchParams({ from: period.dateFrom, to: period.dateTo }),
    [patchParams],
  )
  const setIban = useCallback((next: string) => patchParams({ iban: next }), [patchParams])
  const setMatch = useCallback((next: string) => patchParams({ match: next }), [patchParams])
  const clear = useCallback(() => {
    setDraft('')
    patchParams({ q: '', from: '', to: '', iban: '', match: '' })
  }, [patchParams])

  const periodReversed = Boolean(dateFrom && dateTo && dateTo < dateFrom)

  return {
    filters,
    match,
    setMatch,
    periodReversed,
    searchDraft: draft,
    setSearchDraft: setDraft,
    setPeriod,
    setIban,
    clear,
    hasFilters: Boolean(urlQuery || dateFrom || dateTo || iban || tx || match),
  }
}

/** Filters plus the tab counts and open sum that follow them. */
export function useBankFilteredSummary() {
  const filterState = useBankTransactionFilters()
  const summaryQuery = useBankTransactionSummary(filterState.filters, !filterState.periodReversed)
  return { filterState, summary: summaryQuery.data }
}
