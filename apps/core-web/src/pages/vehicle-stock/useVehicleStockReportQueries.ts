import { useVehicleStockAgeReport, useVehicleStockMarginReport, type VehicleStockAgeBucket, type VehicleStockAgeReportFilters } from '@/api/vehicle-stock'
import { useReportSiteScope } from '@/features/reports/report-site-scope'

export type AgeExportFilters = Omit<VehicleStockAgeReportFilters, 'page' | 'limit'>

type ReportQueryState = {
  bucket: string
  inventoryRole: string
  stockStatus: string
  from: string
  to: string
  seller: string
  page: number
  sortQuery: { sort?: string }
  searchQuery: { q?: string }
}

/** Active age-report filters; "ALL" means no filter. */
function buildAgeFilters(
  { bucket, inventoryRole, stockStatus }: { bucket: string; inventoryRole: string; stockStatus: string },
  extra: AgeExportFilters,
): AgeExportFilters {
  return {
    ...extra,
    ...(bucket !== 'ALL' ? { bucket: bucket as VehicleStockAgeBucket } : {}),
    ...(inventoryRole !== 'ALL' ? { inventory_role: inventoryRole } : {}),
    ...(stockStatus !== 'ALL' ? { stock_status: stockStatus } : {}),
  }
}

/** Site scope plus both paged report queries; the filters double as the CSV export filters. */
export function useVehicleStockReportQueries({ bucket, inventoryRole, stockStatus, from, to, seller, page, sortQuery, searchQuery }: ReportQueryState) {
  const scope = useReportSiteScope()
  const ageExportFilters = buildAgeFilters({ bucket, inventoryRole, stockStatus }, { siteId: scope.siteId, ...sortQuery, ...searchQuery })
  const marginExportFilters = { from, to, siteId: scope.siteId, ...(seller !== 'ALL' ? { sellerEmployeeId: seller } : {}), ...sortQuery }
  const ageReport = useVehicleStockAgeReport({ page, limit: 25, ...ageExportFilters })
  const marginReport = useVehicleStockMarginReport({ page, limit: 25, ...marginExportFilters })
  return { scope, ageExportFilters, marginExportFilters, ageReport, marginReport }
}
