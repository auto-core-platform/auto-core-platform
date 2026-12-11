import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { dateDaysAgo, localIsoDate } from './workshop-kpi-format'
import type { KpiGroupBy } from './workshop-kpi-report-cards'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const GROUP_BY_VALUES: readonly KpiGroupBy[] = ['mechanic', 'week', 'month']

export type WorkshopKpiLinkState = { siteId?: string; from: string; to: string; groupBy?: KpiGroupBy }

/** Report URL for a given range/site, used by the dashboard card. */
export function workshopKpiReportPath({ siteId, from, to, groupBy }: WorkshopKpiLinkState): string {
  const params = new URLSearchParams({ from, to })
  if (siteId) params.set('siteId', siteId)
  if (groupBy) params.set('groupBy', groupBy)
  return `/workshop/reports/kpis?${params.toString()}`
}

/** Reads `from`, `to`, `siteId`, `groupBy` from the URL (rolling 30 days / mechanic as fallback) and writes changes back. */
export function useWorkshopKpiUrlState() {
  const [params, setParams] = useSearchParams()
  const fromParam = params.get('from')
  const toParam = params.get('to')
  const groupParam = params.get('groupBy')
  const siteId = params.get('siteId') ?? ''
  const from = fromParam && ISO_DAY.test(fromParam) ? fromParam : dateDaysAgo(29)
  const to = toParam && ISO_DAY.test(toParam) ? toParam : localIsoDate(new Date())
  const groupBy = GROUP_BY_VALUES.find((value) => value === groupParam) ?? 'mechanic'

  const update = useCallback(
    (key: 'from' | 'to' | 'siteId' | 'groupBy', value: string) => {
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

  return useMemo(() => ({ siteId, from, to, groupBy, update }), [siteId, from, to, groupBy, update])
}
