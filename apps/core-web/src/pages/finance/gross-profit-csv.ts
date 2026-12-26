import type { TFunction } from 'i18next'
import type { GrossProfitFigures, GrossProfitReport } from '@/api/gross-profit'
import { csvDecimal, serializeCsv } from '@/lib/csv'

const HEADER = [
  'area',
  'revenue',
  'cost',
  'gross_profit',
  'percent',
  'without_cost',
  'hours',
  'previous_revenue',
  'previous_gross_profit',
  'previous_percent',
] as const

function line(label: string, current: GrossProfitFigures, previous: GrossProfitFigures) {
  return [
    label,
    csvDecimal(current.revenue),
    csvDecimal(current.cost),
    csvDecimal(current.gross_profit),
    csvDecimal(current.percent),
    csvDecimal(current.revenue_without_cost),
    csvDecimal(current.sold_hours),
    csvDecimal(previous.revenue),
    csvDecimal(previous.gross_profit),
    csvDecimal(previous.percent),
  ]
}

/** One line per area plus the sum, decimal comma, empty where there is no figure. */
export function serializeGrossProfitCsv(report: GrossProfitReport, t: TFunction<'finance'>): string {
  return serializeCsv([
    HEADER.map((key) => t(`grossProfit.columns.${key}`)),
    ...report.rows.map((row) => line(t(`grossProfit.rows.${row.row}`), row.current, row.previous)),
    line(t('grossProfit.rows.total'), report.total.current, report.total.previous),
  ])
}
