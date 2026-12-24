import type { WorkshopKpiReport, WorkshopKpiReportRow } from '@/api/workshop-kpi-reports'
import { KPI_UNASSIGNED_ROW_KEY } from './workshop-kpi-format'

export type KpiMatrixMetric = 'utilisation' | 'productivity' | 'sold'
export type KpiPeriodMode = 'range' | 'week' | 'month'
export type KpiMatrixRow = WorkshopKpiReport['data'][number]

/** `productive` is the clocked time of productive days: the utilisation basis. */
export type KpiMatrixSums = { available: number; clocked: number; productive: number; sold: number }

export type KpiMatrixLine = {
  key: string
  name: string | null
  /** The row of the latest period: inactive, apprentice and productive marks. */
  person: KpiMatrixRow
  unassigned: boolean
  cells: Map<string, KpiMatrixRow>
  sums: KpiMatrixSums
}

export type KpiMatrix = {
  periods: string[]
  /** The days each period column covers inside the range (for the cut-short label). */
  periodDays: Map<string, WorkshopKpiReportRow>
  lines: KpiMatrixLine[]
  columnSums: Map<string, KpiMatrixSums>
  grand: KpiMatrixSums
}

/** The matrix replaces the table when mechanic rows are split per week or month. */
export function isMatrixReport(report: WorkshopKpiReport | undefined): boolean {
  return report?.meta.groupBy === 'mechanic' && (report.meta.period === 'week' || report.meta.period === 'month')
}

function emptySums(): KpiMatrixSums {
  return { available: 0, clocked: 0, productive: 0, sold: 0 }
}

function addRow(sums: KpiMatrixSums, row: KpiMatrixRow): void {
  sums.available += Number(row.available_hours)
  sums.clocked += Number(row.clocked_hours)
  sums.productive += Number(row.utilisation_clocked_hours ?? row.clocked_hours)
  sums.sold += Number(row.sold_hours)
}

/** Rows (mechanic or "unassigned") x periods; row, column and grand sums are built from the same cells. */
export function buildKpiMatrix(report: WorkshopKpiReport): KpiMatrix {
  const periods = [...new Set(report.data.map((row) => row.period))].sort()
  const periodDays = new Map(report.data.map((row) => [row.period, row]))
  const lines = new Map<string, KpiMatrixLine>()
  const columnSums = new Map(periods.map((period) => [period, emptySums()]))
  const grand = emptySums()
  for (const row of report.data) {
    const unassigned = row.mechanic_id === null
    const key = row.mechanic_id ?? KPI_UNASSIGNED_ROW_KEY
    const line = lines.get(key) ?? { key, name: row.mechanic_name, person: row, unassigned, cells: new Map(), sums: emptySums() }
    lines.set(key, line)
    line.cells.set(row.period, row)
    if (row.period >= line.person.period) line.person = row
    addRow(line.sums, row)
    addRow(columnSums.get(row.period) as KpiMatrixSums, row)
    addRow(grand, row)
  }
  return { periods, periodDays, lines: [...lines.values()], columnSums, grand }
}

/** Same 1 h clocked threshold as the API for Leistungsgrad. */
const MIN_CLOCKED_HOURS_FOR_RATIOS = 1

/** Metric of a cell or of a row/column sum (ratios are recomputed from the summed hours); null without a base. */
export function matrixMetricValue(sums: KpiMatrixSums, metric: KpiMatrixMetric): string | null {
  if (metric === 'sold') return sums.sold.toFixed(2)
  const [part, base] = metric === 'utilisation' ? [sums.productive, sums.available] : [sums.sold, sums.clocked]
  if (metric === 'productivity' && base < MIN_CLOCKED_HOURS_FOR_RATIOS) return null
  return base > 0 ? ((part / base) * 100).toFixed(2) : null
}

export function matrixRowSums(row: KpiMatrixRow): KpiMatrixSums {
  const sums = emptySums()
  addRow(sums, row)
  return sums
}

export function matrixMetricSuffix(metric: KpiMatrixMetric): string {
  return metric === 'sold' ? '' : ' %'
}
