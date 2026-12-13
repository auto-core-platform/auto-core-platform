import { useCallback, useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Button } from '@/components/ui/button'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useWorkshopKpiReport, type WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { cn } from '@/lib/utils'
import { KPI_UNASSIGNED_ROW_KEY, splitKpiRows } from './workshop-kpi-format'
import { useWorkshopKpiUrlState } from './workshop-kpi-url'
import { ThroughputCard } from './workshop-kpi-throughput-card'
import { KpiFilters, PartsTurnoverCard, UnbilledWorkCard, type KpiGroupBy } from './workshop-kpi-report-cards'
import { KpiLaborSection } from './workshop-kpi-matrix-card'
import { buildKpiMatrix, isMatrixReport, matrixMetricValue, matrixRowSums, type KpiMatrixMetric, type KpiPeriodMode } from './workshop-kpi-matrix'
import { KpiCompareRangeNote, useKpiComparison } from './workshop-kpi-compare'
import { KpiTiles } from './workshop-kpi-summary'
import { PageHeader } from '@/components/layout/PageHeader'

type ReportsTranslate = TFunction<'reports'>

function formatIsoDay(iso: string): string {
  const [, month, day] = iso.split('-')
  return `${day}.${month}.`
}

function UntilTodayNote({ meta }: { meta: WorkshopKpiReport['meta'] | undefined }) {
  const { t } = useTranslation('reports')
  if (!meta?.effective_to || meta.effective_to >= meta.to) return null
  return (
    <p role="status" className="text-sm text-muted-foreground" data-testid="kpi-until-today">
      {t('workshopKpi.untilToday', { date: formatIsoDay(meta.effective_to) })}
    </p>
  )
}

export function serializeWorkshopKpiCsv(report: WorkshopKpiReport, t: ReportsTranslate): string {
  const headers = [
    t('workshopKpi.csv.headers.dataType'),
    t('workshopKpi.csv.headers.mechanic'),
    t('workshopKpi.csv.headers.period'),
    t('workshopKpi.csv.headers.periodStart'),
    t('workshopKpi.csv.headers.periodEnd'),
    t('workshopKpi.csv.headers.availableHours'),
    t('workshopKpi.csv.headers.clockedHours'),
    t('workshopKpi.csv.headers.soldHours'),
    t('workshopKpi.csv.headers.laborNetRevenueEur'),
    t('workshopKpi.csv.headers.partsNetRevenueEur'),
    t('workshopKpi.csv.headers.feesNetRevenueEur'),
    t('workshopKpi.csv.headers.utilisationPercent'),
    t('workshopKpi.csv.headers.productivityPercent'),
    t('workshopKpi.csv.headers.closedOrders'),
    t('workshopKpi.csv.headers.avgNetRevenuePerOrderEur'),
    t('workshopKpi.csv.headers.effectiveHourlyRateEur'),
    t('workshopKpi.csv.headers.revenuePerClockedHourEur'),
    t('workshopKpi.csv.headers.openLaborEntries'),
    t('workshopKpi.csv.headers.issuedCostEur'),
    t('workshopKpi.csv.headers.averageStockValueEur'),
    t('workshopKpi.csv.headers.turnover'),
    t('workshopKpi.csv.headers.unvaluedStockItems'),
    t('workshopKpi.csv.headers.sku'),
    t('workshopKpi.csv.headers.article'),
    t('workshopKpi.csv.headers.quantity'),
    t('workshopKpi.csv.headers.stockValueEur'),
    t('workshopKpi.csv.headers.daysSinceIssue'),
    t('workshopKpi.csv.headers.siteTimezone'),
    t('workshopKpi.csv.headers.grouping'),
    t('workshopKpi.csv.headers.unassignedMechanics'),
  ]
  const emptyWorkMetrics = ['', '', '', '', '', '', '', '', '', '', '', '', '']
  const emptyTurnoverMetrics = ['', '', '', '']
  const emptySlowMoverDetails = ['', '', '', '', '']
  const dateRange = `${report.meta.from}–${report.meta.to}`
  const { rows: laborRows, totals: laborTotals } = splitKpiRows(report)
  const workRows = [...laborRows, ...(laborTotals ? [laborTotals] : [])].map((row) => [
    t('workshopKpi.csv.rowTypes.workPerformance'),
    row === laborTotals
      ? t('workshopKpi.totalPeriod')
      : row.key === KPI_UNASSIGNED_ROW_KEY
        ? t('workshopKpi.unassignedRow.label')
        : (row.mechanic_name ?? ''),
    row.period,
    row.period_start,
    row.period_end,
    row.available_hours,
    row.clocked_hours,
    row.sold_hours,
    row.labor_net_revenue,
    row.parts_net_revenue,
    row.fees_net_revenue,
    row.utilisation_percent ?? '',
    row.productivity_percent ?? '',
    String(row.closed_orders),
    row.average_net_revenue_per_order ?? '',
    row.effective_hourly_rate ?? '',
    row.revenue_per_clocked_hour ?? '',
    String(row.open_labor_entry_count),
    ...emptyTurnoverMetrics,
    ...emptySlowMoverDetails,
    '',
    '',
    '',
  ])
  const turnoverRow = [
    t('workshopKpi.csv.rowTypes.partsTurnover'),
    '',
    dateRange,
    report.meta.from,
    report.meta.to,
    ...emptyWorkMetrics,
    report.parts_turnover.issued_cost,
    report.parts_turnover.average_stock_value ?? '',
    report.parts_turnover.turnover ?? '',
    String(report.parts_turnover.unvalued_stock_item_count),
    ...emptySlowMoverDetails,
    '',
    '',
    '',
  ]
  const slowMoverRows = report.parts_turnover.slow_movers.map((part) => [
    t('workshopKpi.csv.rowTypes.slowMover'),
    '',
    dateRange,
    report.meta.from,
    report.meta.to,
    ...emptyWorkMetrics,
    ...emptyTurnoverMetrics,
    part.sku,
    part.name,
    part.quantity_on_hand,
    part.stock_value ?? '',
    part.days_since_last_issue === null ? t('workshopKpi.never') : String(part.days_since_last_issue),
    '',
    '',
    '',
  ])
  const reportInfoRow = [
    t('workshopKpi.csv.rowTypes.reportInfo'),
    '',
    dateRange,
    report.meta.from,
    report.meta.to,
    ...emptyWorkMetrics,
    ...emptyTurnoverMetrics,
    ...emptySlowMoverDetails,
    report.meta.timezone,
    report.meta.groupBy,
    String(report.meta.unassigned_mechanic_count),
  ]

  return serializeCsv([headers, ...workRows, turnoverRow, ...slowMoverRows, reportInfoRow])
}

/** CSV of the matrix: one line per mechanic, one column per period plus the sums, for the chosen metric. */
export function serializeWorkshopKpiMatrixCsv(report: WorkshopKpiReport, metric: KpiMatrixMetric, t: ReportsTranslate): string {
  const matrix = buildKpiMatrix(report)
  const total = t('workshopKpi.matrix.total')
  const value = (sums: Parameters<typeof matrixMetricValue>[0]) => matrixMetricValue(sums, metric) ?? ''
  return serializeCsv([
    [t('workshopKpi.laborPerformance.columns.mechanic'), ...matrix.periods, total],
    ...matrix.lines.map((line) => [
      line.unassigned ? t('workshopKpi.unassignedRow.label') : (line.name ?? ''),
      ...matrix.periods.map((period) => {
        const cell = line.cells.get(period)
        return cell ? value(matrixRowSums(cell)) : ''
      }),
      value(line.sums),
    ]),
    [total, ...matrix.periods.map((period) => value(matrix.columnSums.get(period) ?? { available: 0, clocked: 0, sold: 0 })), value(matrix.grand)],
  ])
}

function kpiFilters(siteId: string, from: string, to: string, groupBy: KpiGroupBy, period: KpiPeriodMode) {
  return { siteId, from, to, groupBy, ...(groupBy === 'mechanic' && period !== 'range' ? { period } : {}) }
}

function serializeKpiExport(report: WorkshopKpiReport, metric: KpiMatrixMetric, t: ReportsTranslate): string {
  return isMatrixReport(report) ? serializeWorkshopKpiMatrixCsv(report, metric, t) : serializeWorkshopKpiCsv(report, t)
}

function useKpiFilterState() {
  const session = useAuthSession()
  const sites = useMySites()
  const { siteId, from, to, groupBy, update } = useWorkshopKpiUrlState()
  const [period, setPeriod] = useState<KpiPeriodMode>('range')
  const [matrixMetric, setMatrixMetric] = useState<KpiMatrixMetric>('utilisation')
  const knownSites = sites.data ?? []
  // A site from the URL that is not accessible (any more) falls back to the active or first site.
  const urlSiteId = knownSites.some((site) => site.id === siteId) ? siteId : ''
  const selectedSiteId = urlSiteId || session.data?.activeSiteId || knownSites[0]?.id || ''
  const setSiteId = (value: string) => update('siteId', value)
  const setFrom = (value: string) => update('from', value)
  const setTo = (value: string) => update('to', value)
  const setGroupBy = (value: KpiGroupBy) => update('groupBy', value)
  return { sites: knownSites, siteId: selectedSiteId, isActiveSite: selectedSiteId === session.data?.activeSiteId, from, to, groupBy, period, matrixMetric, setSiteId, setFrom, setTo, setGroupBy, setPeriod, setMatrixMetric }
}

function useKpiCsvExport(report: WorkshopKpiReport | undefined, metric: KpiMatrixMetric) {
  const { t } = useTranslation(['reports', 'common'])
  return useCallback(() => {
    if (!report) return
    downloadCsv(serializeKpiExport(report, metric, t), 'workshop-kpis.csv')
  }, [report, metric, t])
}

export default function WorkshopKpiReportsPage() {
  const { t } = useTranslation(['reports', 'common'])
  useEffect(() => {
    void ensureNamespaceLoaded('reports')
  }, [])

  const state = useKpiFilterState()
  const { siteId: selectedSiteId, from, to, groupBy, period, matrixMetric } = state
  const sites = state.sites
  const report = useWorkshopKpiReport(kpiFilters(selectedSiteId, from, to, groupBy, period))
  const { compare, setCompare, range, previousReport, isError: compareFailed, retry: retryCompare } = useKpiComparison({ siteId: selectedSiteId, from, to, groupBy })
  const missingValue = t('common:placeholders.missing')
  const exportCsv = useKpiCsvExport(report.data, matrixMetric)

  return (
    <div className={cn('space-y-6', PHONE_TOUCH_CONTROLS)}>
      <PageHeader
        className="mb-0"
        title={t('workshopKpi.pageTitle')}
        description={t('workshopKpi.pageDescription')}
        actions={
          <Button onClick={exportCsv} disabled={!report.data}>
            <Download className="mr-2 h-4 w-4" />
            {t('workshopKpi.exportCsv')}
          </Button>
        }
      />
      <KpiFilters
        sites={sites}
        siteId={selectedSiteId}
        from={from}
        to={to}
        groupBy={groupBy}
        period={period}
        compare={compare}
        onSiteChange={state.setSiteId}
        onFromChange={state.setFrom}
        onToChange={state.setTo}
        onGroupByChange={state.setGroupBy}
        onPeriodChange={state.setPeriod}
        onCompareChange={setCompare}
      />
      {report.isError && (
        <DashboardCardError
          showPlaceholder={false}
          message={getErrorMessage(report.error, t('common:apiErrors.workshop.kpiLoadFailed'))}
          onRetry={() => {
            void report.refetch()
            retryCompare()
          }}
        />
      )}
      <KpiCompareRangeNote range={range} isError={compareFailed} onRetry={retryCompare} />
      <UntilTodayNote meta={report.data?.meta} />
      <KpiTiles totals={report.data?.totals} previousTotals={previousReport?.totals} isLoading={report.isLoading} isError={report.isError} missing={missingValue} />
      <KpiLaborSection
        groupBy={groupBy}
        period={period}
        report={report.data}
        previousReport={previousReport}
        isLoading={report.isLoading}
        missing={missingValue}
        metric={matrixMetric}
        onMetricChange={state.setMatrixMetric}
      />
      <ThroughputCard report={report.data} isLoading={report.isLoading} missing={missingValue} />
      <UnbilledWorkCard report={report.data} missing={missingValue} showLink={state.isActiveSite} />
      <PartsTurnoverCard report={report.data} missing={missingValue} />
    </div>
  )
}
