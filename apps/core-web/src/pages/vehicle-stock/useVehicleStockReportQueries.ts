import { useVehicleStockAgeReport, useVehicleStockMarginReport, type VehicleStockAgeBucket, type VehicleStockAgeReportFilters } from '@/api/vehicle-stock'
import { useReportSiteScope } from '@/features/reports/report-site-scope'

export type AgeExportFilters = Omit<VehicleStockAgeReportFilters, 'page' | 'limit'>

type ReportQueryState = {
  bucket: string
  inventoryRole: string
  stockStatus: string
  from: string
  to: string
  page: number
}

/** Site scope plus both paged report queries; the filters double as the CSV export filters. */
export function useVehicleStockReportQueries({ bucket, inventoryRole, stockStatus, from, to, page }: ReportQueryState) {
  const scope = useReportSiteScope()
  const ageExportFilters: AgeExportFilters = {
    siteId: scope.siteId,
    ...(bucket !== 'ALL' ? { bucket: bucket as VehicleStockAgeBucket } : {}),
    ...(inventoryRole !== 'ALL' ? { inventory_role: inventoryRole } : {}),
    ...(stockStatus !== 'ALL' ? { stock_status: stockStatus } : {}),
  }
  const marginExportFilters = { from, to, siteId: scope.siteId }
  const ageReport = useVehicleStockAgeReport({ page, limit: 25, ...ageExportFilters })
  const marginReport = useVehicleStockMarginReport({ page, limit: 25, ...marginExportFilters })
  return { scope, ageExportFilters, marginExportFilters, ageReport, marginReport }
}
