import { useAccess } from '@/access/use-access'
import { canViewVehicleStockMargin } from '@/features/actions/action-role-predicates'
import type { ReportHeader } from './VehicleStockReportTable'

type ReportTab = 'age' | 'margin'

/** The margin report needs `vehicle_stock.cost.read`: without it a shared `?tab=margin` link falls back to the age report. */
export function useReportMarginAccess(requestedTab: ReportTab): { canViewMargin: boolean; tab: ReportTab } {
  const canViewMargin = canViewVehicleStockMargin(useAccess())
  return { canViewMargin, tab: canViewMargin ? requestedTab : 'age' }
}

/** Ordering by cost would leak hidden values, so the cost column is not sortable without the right. */
export function withoutCostSort(headers: ReportHeader[], canViewCost: boolean): ReportHeader[] {
  if (canViewCost) return headers
  return headers.map((header) => (header.sortField === 'cost_basis' ? { ...header, sortField: undefined } : header))
}
