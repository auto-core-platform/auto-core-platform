import { useTranslation } from 'react-i18next'
import { useWorkshopKpiReport, type WorkshopKpiReport, type WorkshopKpiReportRow } from '@/api/workshop-kpi-reports'
import { formatCurrency, formatNumber } from '@/lib/format'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { cn } from '@/lib/utils'
import { formatKpiPeriod } from './workshop-kpi-format'

export type KpiCompareMode = 'previous' | 'month' | 'year' | 'off'
export type KpiDeltaMetric = 'utilisation' | 'productivity' | 'sold' | 'laborNet'

const DAY_MS = 86_400_000

function parseIso(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function shiftYear(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  // 29.02. falls back to 28.02. in a non-leap year.
  const lastDay = new Date(Date.UTC(y - 1, m, 0)).getUTCDate()
  return toIso(Date.UTC(y - 1, m - 1, Math.min(d, lastDay)))
}

/** Same days one month earlier, clamped to that month's length; a full month stays a full month. */
function shiftMonth(from: string, to: string): { from: string; to: string } {
  const shift = (iso: string, toMonthEnd: boolean) => {
    const [y, m, d] = isoParts(iso)
    const lastDay = new Date(Date.UTC(y, m - 1, 0)).getUTCDate()
    return toIso(Date.UTC(y, m - 2, toMonthEnd ? lastDay : Math.min(d, lastDay)))
  }
  return { from: shift(from, false), to: shift(to, wholeMonths(from, to) != null) }
}

function isoParts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split('-').map(Number)
  return [y, m, d]
}

/** Number of whole calendar months when the range runs from the 1st to a month's last day, else null. */
function wholeMonths(from: string, to: string): number | null {
  const [fy, fm, fd] = isoParts(from)
  const [ty, tm, td] = isoParts(to)
  if (fd !== 1 || td !== new Date(Date.UTC(ty, tm, 0)).getUTCDate()) return null
  const months = (ty - fy) * 12 + (tm - fm) + 1
  return months > 0 ? months : null
}

/**
 * "previous" = the same number of whole calendar months directly before (when the range is whole months),
 * otherwise the same-length range directly before `from`; "month" = same days one month earlier (the dashboard
 * card's comparison); "year" = same range one year earlier.
 */
export function compareRange(mode: KpiCompareMode, from: string, to: string): { from: string; to: string } | null {
  if (mode === 'off' || !from || !to || parseIso(to) < parseIso(from)) return null
  if (mode === 'month') return shiftMonth(from, to)
  if (mode === 'year') return { from: shiftYear(from), to: shiftYear(to) }
  const months = wholeMonths(from, to)
  if (months != null) {
    const [fy, fm] = isoParts(from)
    return { from: toIso(Date.UTC(fy, fm - 1 - months, 1)), to: toIso(parseIso(from) - DAY_MS) }
  }
  const days = Math.round((parseIso(to) - parseIso(from)) / DAY_MS) + 1
  const prevTo = parseIso(from) - DAY_MS
  return { from: toIso(prevTo - (days - 1) * DAY_MS), to: toIso(prevTo) }
}

const FIELD: Record<KpiDeltaMetric, keyof WorkshopKpiReportRow> = {
  utilisation: 'utilisation_percent',
  productivity: 'productivity_percent',
  sold: 'sold_hours',
  laborNet: 'labor_net_revenue',
}

/** Current minus previous; null when either side is missing or there is no comparison row. */
export function deltaValue(
  metric: KpiDeltaMetric,
  current: WorkshopKpiReportRow,
  previous: WorkshopKpiReportRow | undefined,
): number | null {
  const now = current[FIELD[metric]]
  const before = previous?.[FIELD[metric]]
  if (now == null || before == null) return null
  const diff = Number(now) - Number(before)
  return Number.isFinite(diff) ? diff : null
}

/** Mechanic rows match by mechanic; week/month rows have no counterpart, only the total does. */
export function previousRowFor(
  row: WorkshopKpiReportRow,
  previous: WorkshopKpiReport | undefined,
  groupBy: string,
): WorkshopKpiReportRow | undefined {
  if (!previous) return undefined
  if (row.key === 'total') return previous.totals
  if (groupBy !== 'mechanic') return undefined
  return previous.data.find((candidate) => candidate.key === row.key)
}

function formatDelta(metric: KpiDeltaMetric, diff: number): string {
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : ''
  const abs = Math.abs(diff)
  if (metric === 'laborNet') return `${sign}${formatCurrency(abs)}`
  return `${sign}${formatNumber(abs, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
}

export function KpiDelta({ metric, diff }: { metric: KpiDeltaMetric; diff: number | null }) {
  const { t } = useTranslation('reports')
  if (diff == null) return null
  const rounded = Math.abs(diff) < 0.05 && metric !== 'laborNet' ? 0 : diff
  const arrow = rounded > 0 ? '▲' : rounded < 0 ? '▼' : '='
  const unit = metric === 'sold' ? ` ${t('workshopKpi.compare.hoursUnit')}` : metric === 'laborNet' ? '' : ` ${t('workshopKpi.compare.ppUnit')}`
  return (
    <span
      data-testid={`kpi-delta-${metric}`}
      className={cn(
        'block text-xs font-medium',
        rounded > 0 && 'text-success',
        rounded < 0 && 'text-destructive',
        rounded === 0 && 'text-muted-foreground',
      )}
    >
      <span aria-hidden="true">{arrow} </span>
      {formatDelta(metric, rounded)}
      {unit}
    </span>
  )
}

/** Comparison mode plus the second report query for the comparison range (off by default when the range is invalid). */
export function useKpiComparison(filters: { siteId: string; from: string; to: string; groupBy: 'mechanic' | 'week' | 'month' }, compare: KpiCompareMode, mechanicDetail: boolean) {
  const range = compareRange(compare, filters.from, filters.to)
  const query = useWorkshopKpiReport({ ...filters, from: range?.from ?? '', to: range?.to ?? '' }, range != null, { mechanicDetail })
  return {
    range,
    previousReport: range ? query.data : undefined,
    isError: range != null && query.isError,
    retry: () => void query.refetch(),
  }
}

export function KpiCompareRangeNote({
  range,
  isError,
  onRetry,
}: {
  range: { from: string; to: string } | null
  isError: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation('reports')
  if (!range) return null
  if (isError) {
    return <DashboardCardError showPlaceholder={false} message={t('workshopKpi.compare.failed')} onRetry={onRetry} />
  }
  return (
    <p className="text-sm text-muted-foreground" data-testid="kpi-compare-range">
      {t('workshopKpi.compare.range', { range: formatKpiPeriod(`${range.from} – ${range.to}`) })}
    </p>
  )
}
