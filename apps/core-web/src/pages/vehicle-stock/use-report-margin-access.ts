import { useAccess } from '@/access/use-access'
import { canViewVehicleStockMargin } from '@/features/actions/action-role-predicates'

type ReportTab = 'age' | 'margin'

/** The margin report needs `vehicle_stock.report.margin`: without it a shared `?tab=margin` link falls back to the age report. */
export function useReportMarginAccess(requestedTab: ReportTab): { canViewMargin: boolean; tab: ReportTab } {
  const canViewMargin = canViewVehicleStockMargin(useAccess())
  return { canViewMargin, tab: canViewMargin ? requestedTab : 'age' }
}
