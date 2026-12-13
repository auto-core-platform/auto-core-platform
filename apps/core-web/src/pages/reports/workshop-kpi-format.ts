import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { formatCurrency, formatDate, formatMonthYear, formatNumber } from '@/lib/format'
import { i18n } from '@/lib/i18n'

/** Row key the API gives to invoiced work without a mechanic. */
export const KPI_UNASSIGNED_ROW_KEY = 'unassigned'

export function number(value: string | null | undefined, suffix = '', missing = '—'): string {
  return value == null
    ? missing
    : `${formatNumber(Number(value), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${suffix}`
}

/** Days a period row covers inside the report range (the API's period_start/period_end/period_partial). */
export type KpiPeriodBounds = Pick<WorkshopKpiReport['data'][number], 'period_start' | 'period_end' | 'period_partial'>

const MS_PER_DAY = 86_400_000

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** Monday and Sunday of an ISO week "YYYY-Www". */
function isoWeekSpan(year: number, week: number): { start: string; end: string } {
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const monday = new Date(jan4.getTime() + ((week - 1) * 7 - ((jan4.getUTCDay() || 7) - 1)) * MS_PER_DAY)
  return { start: isoDay(monday), end: isoDay(new Date(monday.getTime() + 6 * MS_PER_DAY)) }
}

/** "16.–22.11.", "30.11." or "26.10.–1.11." from two ISO days of the same year. */
function dayRange(start: string, end: string): string {
  const [, startMonth, startDay] = start.split('-').map(Number)
  const [, endMonth, endDay] = end.split('-').map(Number)
  if (start === end) return `${endDay}.${endMonth}.`
  return startMonth === endMonth ? `${startDay}.–${endDay}.${endMonth}.` : `${startDay}.${startMonth}.–${endDay}.${endMonth}.`
}

function periodRangeLabel(start: string, end: string, partial: boolean, label: (range: string) => string): string {
  const range = dayRange(start, end)
  return label(partial ? i18n.t('reports:workshopKpi.periodLabel.only', { range }) : range)
}

/**
 * Screen label of a report period. Week keys ("2026-W47") become "KW 47 · 16.–22.11.", month keys ("2026-11")
 * "November 2026"; a week or month the range cuts short names its real days ("KW 49 · nur 30.11."). A range label
 * "2026-10-01 – 2026-10-27" shows as dd.MM.yyyy. The CSV keeps the raw key plus separate start/end columns.
 */
export function formatKpiPeriod(period: string, bounds?: KpiPeriodBounds): string {
  const week = /^(\d{4})-W(\d{2})$/.exec(period)
  if (week) {
    const full = isoWeekSpan(Number(week[1]), Number(week[2]))
    const start = bounds?.period_start ?? full.start
    const end = bounds?.period_end ?? full.end
    return periodRangeLabel(start, end, bounds?.period_partial ?? false, (range) =>
      i18n.t('reports:workshopKpi.periodLabel.week', { week: Number(week[2]), range }),
    )
  }
  const month = /^(\d{4})-(\d{2})$/.exec(period)
  if (month) {
    const monthName = formatMonthYear(new Date(Date.UTC(Number(month[1]), Number(month[2]) - 1, 1)), 'UTC')
    if (!bounds?.period_partial) return monthName
    return periodRangeLabel(bounds.period_start, bounds.period_end, true, (range) => `${monthName} · ${range}`)
  }
  return period.replace(/\d{4}-\d{2}-\d{2}/g, (isoDate) => formatDate(isoDate, { timeZone: 'UTC' }))
}

/** Euro amount with the German grouping ("€ 23.500,00"), or the placeholder for a missing value. */
export function money(value: string | null | undefined, missing = '—'): string {
  return value == null ? missing : formatCurrency(value)
}

export function localIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function dateDaysAgo(days: number): string {
  const date = new Date()
  date.setDate(date.getDate() - days)
  return localIsoDate(date)
}

/**
 * Splits a report into body rows and the period sum. With week/month grouping the period itself labels each row.
 * With exactly one period the sum is not repeated; the single row shows the sum's figures (the backend counts
 * distinct orders there, a period row counts one order per invoice) under the period's label.
 */
export function splitKpiRows(report: WorkshopKpiReport): { rows: WorkshopKpiReport['data']; totals: WorkshopKpiReport['totals'] | null; periodGrouped: boolean } {
  const periodGrouped = report.meta.groupBy !== 'mechanic'
  if (periodGrouped && report.data.length === 1) {
    const [only] = report.data
    return { rows: [{ ...report.totals, key: only.key, period: only.period, period_start: only.period_start, period_end: only.period_end, period_partial: only.period_partial }], totals: null, periodGrouped }
  }
  return { rows: report.data, totals: report.totals, periodGrouped }
}

/** Attendance columns are HR data: the API sends null without hr.attendance.read, then the UI hides them. */
export function hasAttendanceData(report: WorkshopKpiReport | undefined): boolean {
  return !report || report.totals.attended_hours != null
}
