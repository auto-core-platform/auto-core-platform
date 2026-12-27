import { useVehicleStockAgeReport, useVehicleStockMarginReport, type VehicleStockAgeBucket, type VehicleStockAgeReportFilters } from '@/api/vehicle-stock'
import { useReportSiteScope } from '@/features/reports/report-site-scope'
import type { StockAsOf } from './stock-as-of'

export type AgeExportFilters = Omit<VehicleStockAgeReportFilters, 'page' | 'limit'>

type ReportQueryState = {
  bucket: string
  inventoryRole: string
  stockStatus: string
  missingCost: string
  stockAsOf: StockAsOf
  from: string
  to: string
  seller: string
  page: number
  sortQuery: { sort?: string }
  searchQuery: { q?: string }
  /** The margin report needs `vehicle_stock.report.margin`; without it the request is never sent. */
  canViewMargin: boolean
}

/** Active age-report filters; "ALL" means no filter. */
function buildAgeFilters(
  { bucket, inventoryRole, stockStatus, missingCost }: { bucket: string; inventoryRole: string; stockStatus: string; missingCost: string },
  extra: AgeExportFilters,
): AgeExportFilters {
  return {
    ...extra,
    ...(bucket !== 'ALL' ? { bucket: bucket as VehicleStockAgeBucket } : {}),
    ...(inventoryRole !== 'ALL' ? { inventory_role: inventoryRole } : {}),
    ...(stockStatus !== 'ALL' ? { stock_status: stockStatus } : {}),
    ...(missingCost === 'true' ? { missing_cost: missingCost } : {}),
  }
}

/** Site scope plus both paged report queries; the filters double as the CSV export filters. */
export function useVehicleStockReportQueries({ bucket, inventoryRole, stockStatus, missingCost, stockAsOf, from, to, seller, page, sortQuery, searchQuery, canViewMargin }: ReportQueryState) {
  const scope = useReportSiteScope()
  const scopeQuery = { siteId: scope.siteId, ...(scope.legalEntityId ? { legalEntityId: scope.legalEntityId } : {}) }
  const ageExportFilters = buildAgeFilters({ bucket, inventoryRole, stockStatus, missingCost }, { ...scopeQuery, ...(stockAsOf.param ? { asOf: stockAsOf.param } : {}), ...sortQuery, ...searchQuery })
  const marginExportFilters = { from, to, ...scopeQuery, ...(seller !== 'ALL' ? { sellerEmployeeId: seller } : {}), ...sortQuery }
  const ageReport = useVehicleStockAgeReport({ page, limit: 25, ...ageExportFilters }, { enabled: !stockAsOf.error })
  const marginReport = useVehicleStockMarginReport({ page, limit: 25, ...marginExportFilters }, canViewMargin)
  return { scope, ageExportFilters, marginExportFilters, ageReport, marginReport }
}
