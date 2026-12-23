import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { KpiCompareMode } from './workshop-kpi-compare'
import { dateDaysAgo, localIsoDate } from './workshop-kpi-format'
import type { KpiMatrixMetric, KpiPeriodMode } from './workshop-kpi-matrix'
import type { KpiGroupBy } from './workshop-kpi-report-cards'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const GROUP_BY_VALUES: readonly KpiGroupBy[] = ['mechanic', 'week', 'month']
const COMPARE_VALUES: readonly KpiCompareMode[] = ['previous', 'month', 'year', 'off']
const PERIOD_VALUES: readonly KpiPeriodMode[] = ['range', 'week', 'month']
const METRIC_VALUES: readonly KpiMatrixMetric[] = ['utilisation', 'productivity', 'sold']

function oneOf<T extends string>(values: readonly T[], raw: string | null, fallback: T): T {
  return values.find((value) => value === raw) ?? fallback
}

export type WorkshopKpiLinkState = { siteId?: string; from: string; to: string; groupBy?: KpiGroupBy; compare?: KpiCompareMode }

/** Report URL for a given range/site, used by the dashboard card. */
export function workshopKpiReportPath({ siteId, from, to, groupBy, compare }: WorkshopKpiLinkState): string {
  const params = new URLSearchParams({ from, to })
  if (siteId) params.set('siteId', siteId)
  if (groupBy) params.set('groupBy', groupBy)
  if (compare) params.set('compare', compare)
  return `/workshop/reports/kpis?${params.toString()}`
}

/** Reads range, site, grouping, comparison, period split and matrix metric from the URL (with fallbacks) and writes changes back. */
export function useWorkshopKpiUrlState() {
  const [params, setParams] = useSearchParams()
  const fromParam = params.get('from')
  const toParam = params.get('to')
  const siteId = params.get('siteId') ?? ''
  const from = fromParam && ISO_DAY.test(fromParam) ? fromParam : dateDaysAgo(29)
  const to = toParam && ISO_DAY.test(toParam) ? toParam : localIsoDate(new Date())
  const groupBy = oneOf(GROUP_BY_VALUES, params.get('groupBy'), 'mechanic')
  const compare = oneOf(COMPARE_VALUES, params.get('compare'), 'previous')
  const period = oneOf(PERIOD_VALUES, params.get('period'), 'range')
  const metric = oneOf(METRIC_VALUES, params.get('metric'), 'utilisation')

  const update = useCallback(
    (key: 'from' | 'to' | 'siteId' | 'groupBy' | 'compare' | 'period' | 'metric', value: string) => {
      // A cleared field keeps the previous value instead of snapping to a default.
      if (!value) return
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          // Persist the effective defaults too, so a reload keeps the visible range.
          next.set('from', prev.get('from') ?? from)
          next.set('to', prev.get('to') ?? to)
          next.set(key, value)
          return next
        },
        { replace: true },
      )
    },
    [setParams, from, to],
  )

  return useMemo(
    () => ({ siteId, from, to, groupBy, compare, period, metric, update }),
    [siteId, from, to, groupBy, compare, period, metric, update],
  )
}
