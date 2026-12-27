import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Download } from 'lucide-react'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canOpenVehicleStock, canViewVehicleStockMargin, canViewVehicleStockReports } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleStockReportTab = 'age' | 'margin'

export const VEHICLE_STOCK_REPORT_AGE_BUCKETS = ['over_90', '0_30', '31_60', '61_90', '91_180', 'over_180', 'missing_date'] as const

export type VehicleStockReportsActionRecord = {
  tab: VehicleStockReportTab
  page: number
  pageCount: number
  /** Von/Bis of the margin report is empty or reversed: export and paging would act on a range that is not shown. */
  rangeInvalid?: boolean
}

export type VehicleStockReportsActionContext = {
  navigate: NavigateFunction
  exportCsv: () => void
  exportVatCorrections: () => void
  changeTab: (tab: VehicleStockReportTab) => void
  /** `ALL` or an age bucket key. */
  setBucket: (bucket: string) => void
  changePage: (delta: -1 | 1) => void
  /** Clears the age filters and search, or returns the margin period to year-to-date. */
  resetFilters: () => void
}

type ReportsAction = EntityActionDefinition<VehicleStockReportsActionRecord, VehicleStockReportsActionContext>

const BUCKET_ACTION_IDS: Record<string, string> = {
  ALL: ENTITY_ACTION_IDS.vehicleStockReportsBucketAll,
  '0_30': ENTITY_ACTION_IDS.vehicleStockReportsBucket030,
  '31_60': ENTITY_ACTION_IDS.vehicleStockReportsBucket3160,
  '61_90': ENTITY_ACTION_IDS.vehicleStockReportsBucket6190,
  '91_180': ENTITY_ACTION_IDS.vehicleStockReportsBucket91180,
  over_180: ENTITY_ACTION_IDS.vehicleStockReportsBucketOver180,
  over_90: ENTITY_ACTION_IDS.vehicleStockReportsBucketOver90,
  missing_date: ENTITY_ACTION_IDS.vehicleStockReportsBucketMissingDate,
}

export function vehicleStockReportsBucketActionId(bucket: string): string {
  return BUCKET_ACTION_IDS[bucket] ?? ''
}

type ReportsActionSpec = {
  id: string
  label: string
  kind: 'navigate' | 'run'
  icon?: ReportsAction['icon']
  isEnabled?: ReportsAction['isEnabled']
  run: ReportsAction['run']
}

function reportsAction(spec: ReportsActionSpec): ReportsAction {
  return {
    isAllowed: canViewVehicleStockReports,
    isEnabled: () => true,
    whenUnavailable: 'disable',
    ...spec,
  }
}

export function createVehicleStockReportsActions(t: TFunction<'vehicleStock'>) {
  const stock = {
    ...reportsAction({
      id: ENTITY_ACTION_IDS.vehicleStockReportsStock,
      kind: 'navigate',
      label: t('reports.stock'),
      run: (_record, { navigate }) => navigate(APP_ROUTE_PATHS.vehicleStock),
    }),
    isAllowed: canOpenVehicleStock,
    whenUnavailable: () => 'hide' as const,
  }
  const exportCsv = reportsAction({
    id: ENTITY_ACTION_IDS.vehicleStockReportsExportCsv,
    kind: 'run',
    label: t('reports.exportCsv'),
    icon: Download,
    isEnabled: (record) => !record.rangeInvalid,
    run: (_record, { exportCsv: run }) => run(),
  })
  const vatCorrections = {
    ...reportsAction({
      id: ENTITY_ACTION_IDS.vehicleStockReportsVatCorrections,
      kind: 'run',
      label: t('reports.vatCorrections'),
      icon: Download,
      run: (_record, { exportVatCorrections }) => exportVatCorrections(),
    }),
    isAllowed: canViewVehicleStockMargin,
    whenUnavailable: () => 'hide' as const,
  }
  const showAge = reportsAction({
    id: ENTITY_ACTION_IDS.vehicleStockReportsShowAge,
    kind: 'run',
    label: t('reports.ageTab'),
    run: (_record, { changeTab }) => changeTab('age'),
  })
  const showMargin = {
    ...reportsAction({
      id: ENTITY_ACTION_IDS.vehicleStockReportsShowMargin,
      kind: 'run',
      label: t('reports.marginTab'),
      run: (_record, { changeTab }) => changeTab('margin'),
    }),
    isAllowed: canViewVehicleStockMargin,
    whenUnavailable: () => 'hide' as const,
  }
  const previousPage = reportsAction({
    id: ENTITY_ACTION_IDS.vehicleStockReportsPreviousPage,
    kind: 'run',
    label: t('reports.paginationPrev'),
    isEnabled: (record) => record.page > 1 && !record.rangeInvalid,
    run: (_record, { changePage }) => changePage(-1),
  })
  const nextPage = reportsAction({
    id: ENTITY_ACTION_IDS.vehicleStockReportsNextPage,
    kind: 'run',
    label: t('reports.paginationNext'),
    isEnabled: (record) => record.page < record.pageCount && !record.rangeInvalid,
    run: (_record, { changePage }) => changePage(1),
  })
  const resetFilters = reportsAction({
    id: ENTITY_ACTION_IDS.vehicleStockReportsResetFilters,
    kind: 'run',
    label: t('reports.resetFilters'),
    run: (_record, { resetFilters: run }) => run(),
  })
  const bucketAction = (bucket: string, label: string) =>
    reportsAction({
      id: vehicleStockReportsBucketActionId(bucket),
      kind: 'run',
      label,
      isEnabled: (record) => record.tab === 'age',
      run: (_record, { setBucket }) => setBucket(bucket),
    })
  const bucketAll = bucketAction('ALL', t('reports.filtersAll'))
  const buckets = VEHICLE_STOCK_REPORT_AGE_BUCKETS.map((bucket) =>
    bucketAction(bucket, t(`reports.ageBuckets.${bucket}`)),
  )

  return { stock, exportCsv, vatCorrections, showAge, showMargin, previousPage, nextPage, resetFilters, bucketAll, buckets }
}

export function listVehicleStockReportsActions(t: TFunction<'vehicleStock'>): ReportsAction[] {
  const { buckets, ...rest } = createVehicleStockReportsActions(t)
  return [...Object.values(rest).filter((value): value is ReportsAction => !Array.isArray(value)), ...buckets]
}
