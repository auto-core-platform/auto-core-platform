import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { formatCurrency, formatDate, formatNumber } from '@/lib/format'

/** Row key the API gives to invoiced work without a mechanic. */
export const KPI_UNASSIGNED_ROW_KEY = 'unassigned'

export function number(value: string | null | undefined, suffix = '', missing = '—'): string {
  return value == null
    ? missing
    : `${formatNumber(Number(value), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${suffix}`
}

/** The report period arrives as "2026-10-01 – 2026-10-27"; the screen shows it as dd.MM.yyyy (the CSV keeps the raw text). */
export function formatKpiPeriod(period: string): string {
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
    return { rows: [{ ...report.totals, key: only.key, period: only.period }], totals: null, periodGrouped }
  }
  return { rows: report.data, totals: report.totals, periodGrouped }
}

/** Attendance columns are HR data: the API sends null without hr.attendance.read, then the UI hides them. */
export function hasAttendanceData(report: WorkshopKpiReport | undefined): boolean {
  return !report || report.totals.attended_hours != null
}
