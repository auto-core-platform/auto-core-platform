import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { AgentProposalFilters } from '@/api/agent-proposals'

export const HISTORY_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'FAILED'] as const
export const HISTORY_PERIODS = ['today', '7d', '30d'] as const

export type HistoryStatus = (typeof HISTORY_STATUSES)[number]
export type HistoryPeriod = (typeof HISTORY_PERIODS)[number]

export interface HistoryFilterState {
  showAll: boolean
  q: string
  status: HistoryStatus | null
  period: HistoryPeriod | null
}

const PERIOD_DAYS: Record<HistoryPeriod, number> = { today: 0, '7d': 7, '30d': 30 }

/** Start of the local day, `days` days back. Stable for the whole day so query keys do not churn. */
export function periodStartIso(period: HistoryPeriod, now: Date = new Date()): string {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - PERIOD_DAYS[period])
  return start.toISOString()
}

/** Reads the filter state from URL params; unknown values are ignored. */
export function parseHistoryFilters(params: URLSearchParams): HistoryFilterState {
  const status = params.get('status')
  const period = params.get('period')
  return {
    showAll: params.get('view') === 'all',
    q: params.get('q') ?? '',
    status: HISTORY_STATUSES.find((value) => value === status) ?? null,
    period: HISTORY_PERIODS.find((value) => value === period) ?? null,
  }
}

/** API filters for the all-status list; keys without a value are omitted. */
export function toProposalFilters(
  state: HistoryFilterState,
  now: Date = new Date(),
): AgentProposalFilters {
  const q = state.q.trim()
  return {
    limit: 100,
    ...(state.status ? { status: state.status } : {}),
    ...(q ? { q } : {}),
    ...(state.period ? { created_from: periodStartIso(state.period, now) } : {}),
  }
}

export function hasActiveHistoryFilters(state: HistoryFilterState): boolean {
  return Boolean(state.q.trim() || state.status || state.period)
}

/** Search, status and period of the proposal history, kept in the URL. */
export function useApprovalHistoryFilters() {
  const [params, setParams] = useSearchParams()
  const state = useMemo(() => parseHistoryFilters(params), [params])
  // Two updates before the next render (debounced search + chip click) must build on each other.
  const latestParams = useRef(params)
  useEffect(() => {
    latestParams.current = params
  }, [params])
  const { showAll, q, status, period } = state

  const update = useCallback(
    (patch: Partial<Record<'view' | 'q' | 'status' | 'period', string | null>>) => {
      const next = new URLSearchParams(latestParams.current)
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      latestParams.current = next
      setParams(next, { replace: true })
    },
    [setParams],
  )

  const setShowAll = useCallback(
    (value: boolean) =>
      update(value ? { view: 'all' } : { view: null, q: null, status: null, period: null }),
    [update],
  )
  const setQuery = useCallback(
    (value: string) => update({ q: value.trim() ? value : null }),
    [update],
  )
  const setStatus = useCallback((value: HistoryStatus | null) => update({ status: value }), [update])
  const setPeriod = useCallback((value: HistoryPeriod | null) => update({ period: value }), [update])

  const filters = useMemo(
    () => toProposalFilters({ showAll, q, status, period }),
    [showAll, q, status, period],
  )

  return {
    state,
    filters,
    /** All-status view with a search or filter that may hide every row. */
    isFiltering: showAll && hasActiveHistoryFilters(state),
    setShowAll,
    setQuery,
    setStatus,
    setPeriod,
  }
}
