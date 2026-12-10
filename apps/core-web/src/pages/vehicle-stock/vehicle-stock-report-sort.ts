import type { VehicleStockReportTab } from '@/features/actions/vehicle-stock-reports-actions'

export type ReportSortDirection = 'asc' | 'desc'
export type ReportSort = { field: string; direction: ReportSortDirection }

export const REPORT_SORT_FIELDS: Record<VehicleStockReportTab, readonly string[]> = {
  age: ['cost_basis', 'days_in_stock', 'asking_price'],
  margin: ['invoice_date', 'gross_margin_eur', 'gross_margin_percent'],
}

/** Reads `field:direction` from the URL; anything unknown for the tab means the default order. */
export function parseReportSort(value: string | null, tab: VehicleStockReportTab): ReportSort | undefined {
  const [field, direction] = (value ?? '').split(':')
  if (!REPORT_SORT_FIELDS[tab].includes(field) || (direction !== 'asc' && direction !== 'desc')) return undefined
  return { field, direction }
}

export function formatReportSort(sort: ReportSort | undefined): string | undefined {
  return sort ? `${sort.field}:${sort.direction}` : undefined
}

/** One click per step: highest first, lowest first, back to the default order. */
export function nextReportSort(current: ReportSort | undefined, field: string): ReportSort | undefined {
  if (current?.field !== field) return { field, direction: 'desc' }
  return current.direction === 'desc' ? { field, direction: 'asc' } : undefined
}

export function ariaSortFor(current: ReportSort | undefined, field: string): 'ascending' | 'descending' | 'none' {
  if (current?.field !== field) return 'none'
  return current.direction === 'asc' ? 'ascending' : 'descending'
}
