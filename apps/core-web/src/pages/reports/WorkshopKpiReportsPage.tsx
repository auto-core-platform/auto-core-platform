import { useCallback, useEffect } from 'react'
import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Button } from '@/components/ui/button'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { createWorkshopKpiExportActions } from '@/features/actions/workshop-kpi-actions'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useWorkshopKpiReport, type WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { useWorkshopKpiPersonReport } from '@/api/workshop-kpi-person-report'
import { KpiPersonNotice } from './workshop-kpi-person-notice'
import { csvDecimal, downloadCsv, serializeCsv } from '@/lib/csv'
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
import { KpiCompareRangeNote, useKpiComparison, type KpiCompareMode } from './workshop-kpi-compare'
import { KpiTiles } from './workshop-kpi-summary'
import { KpiTargetsProvider, ReportTargetMissingHint } from './workshop-kpi-targets'
import { PageHeader } from '@/components/layout/PageHeader'

type ReportsTranslate = TFunction<'reports'>

function formatIsoDay(iso: string): string {
  const [, month, day] = iso.split('-')
  return `${day}.${month}.`
}

/** "09.12." or, while today is the cutoff, "09.12., 04:30": the running day counts only up to this time. */
function asOfLabel(meta: WorkshopKpiReport['meta']): string {
  const day = formatIsoDay(meta.effective_to)
  const at = meta.effective_at
  return at && at.startsWith(meta.effective_to) ? `${day}, ${at.slice(11)}` : day
}

function UntilTodayNote({ meta }: { meta: WorkshopKpiReport['meta'] | undefined }) {
  const { t } = useTranslation('reports')
  if (!meta?.effective_to) return null
  const runningDay = meta.effective_at?.startsWith(meta.effective_to) ?? false
  if (meta.effective_to >= meta.to && !runningDay) return null
  return (
    <p role="status" className="text-sm text-muted-foreground" data-testid="kpi-until-today">
      {t('workshopKpi.untilToday', { date: asOfLabel(meta) })}
    </p>
  )
}

const WORK_METRIC_HEADERS = [
  'availableHours',
  'clockedHours',
  'soldHours',
  'laborNetRevenueEur',
  'partsNetRevenueEur',
  'feesNetRevenueEur',
  'netRevenueEur',
  'utilisationPercent',
  'productivityPercent',
  'closedOrders',
  'avgNetRevenuePerOrderEur',
  'effectiveHourlyRateEur',
  'revenuePerClockedHourEur',
  'openLaborEntries',
] as const

/** Work performance only: one row per mechanic/period, the period sum last (labelled "Summe Zeitraum"). */
export function serializeWorkshopKpiCsv(report: WorkshopKpiReport, t: ReportsTranslate): string {
  const headers = [
    t('workshopKpi.csv.headers.mechanic'),
    t('workshopKpi.csv.headers.period'),
    t('workshopKpi.csv.headers.periodStart'),
    t('workshopKpi.csv.headers.periodEnd'),
    ...WORK_METRIC_HEADERS.map((key) => t(`workshopKpi.csv.headers.${key}`)),
  ]
  const { rows: laborRows, totals: laborTotals } = splitKpiRows(report)
  const workRows = [...laborRows, ...(laborTotals ? [laborTotals] : [])].map((row) => [
    row === laborTotals
      ? t('workshopKpi.totalPeriod')
      : row.key === KPI_UNASSIGNED_ROW_KEY
        ? t('workshopKpi.unassignedRow.label')
        : (row.mechanic_name ?? ''),
    row.period,
    row.period_start,
    row.period_end,
    ...[
      row.available_hours,
      row.clocked_hours,
      row.sold_hours,
      row.labor_net_revenue,
      row.parts_net_revenue,
      row.fees_net_revenue,
      row.net_revenue,
      row.utilisation_percent,
      row.productivity_percent,
      row.closed_orders,
      row.average_net_revenue_per_order,
      row.effective_hourly_rate,
      row.revenue_per_clocked_hour,
      row.open_labor_entry_count,
    ].map(csvDecimal),
  ])
  return serializeCsv([headers, ...workRows])
}

/** Stock only: the turnover figures (header + one row), a blank line, then one row per slow mover. */
export function serializeWorkshopKpiStockCsv(report: WorkshopKpiReport, t: ReportsTranslate): string {
  const turnover = report.parts_turnover
  if (!turnover) return ''
  const turnoverBlock = [
    [
      t('workshopKpi.csv.headers.issuedCostEur'),
      t('workshopKpi.csv.headers.averageStockValueEur'),
      t('workshopKpi.csv.headers.turnover'),
      t('workshopKpi.csv.headers.unvaluedStockItems'),
    ],
    [turnover.issued_cost, turnover.average_stock_value, turnover.turnover, turnover.unvalued_stock_item_count].map(csvDecimal),
  ]
  const slowMoverBlock = [
    [
      t('workshopKpi.csv.headers.sku'),
      t('workshopKpi.csv.headers.article'),
      t('workshopKpi.csv.headers.quantity'),
      t('workshopKpi.csv.headers.stockValueEur'),
      t('workshopKpi.csv.headers.daysSinceIssue'),
    ],
    ...turnover.slow_movers.map((part) => [
      part.sku,
      part.name,
      csvDecimal(part.quantity_on_hand),
      csvDecimal(part.stock_value),
      part.days_since_last_issue === null ? t('workshopKpi.never') : String(part.days_since_last_issue),
    ]),
  ]
  return serializeCsv([...turnoverBlock, [], ...slowMoverBlock])
}

/** CSV of the matrix: one line per mechanic, one column per period plus the sums, for the chosen metric. */
export function serializeWorkshopKpiMatrixCsv(report: WorkshopKpiReport, metric: KpiMatrixMetric, t: ReportsTranslate): string {
  const matrix = buildKpiMatrix(report)
  const total = t('workshopKpi.matrix.total')
  const value = (sums: Parameters<typeof matrixMetricValue>[0]) => csvDecimal(matrixMetricValue(sums, metric))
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
    [total, ...matrix.periods.map((period) => value(matrix.columnSums.get(period) ?? { available: 0, clocked: 0, productive: 0, sold: 0 })), value(matrix.grand)],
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
  const { siteId, from, to, groupBy: urlGroupBy, compare, period, metric: matrixMetric, update } = useWorkshopKpiUrlState()
  // Per-employee grouping needs report.workshop_kpi.mechanic.read and the tenant's opt-in (AUT-3975);
  // without both a mechanic link falls back to months.
  const hasMechanicRight = can(useAccess(), 'report.workshop_kpi.mechanic.read')
  const personReportOff = useWorkshopKpiPersonReport().data?.enabled === false
  const canGroupByMechanic = hasMechanicRight && !personReportOff
  const groupBy: KpiGroupBy = urlGroupBy === 'mechanic' && !canGroupByMechanic ? 'month' : urlGroupBy
  const knownSites = sites.data ?? []
  // A site from the URL that is not accessible (any more) falls back to the active or first site.
  const urlSiteId = knownSites.some((site) => site.id === siteId) ? siteId : ''
  const selectedSiteId = urlSiteId || session.data?.activeSiteId || knownSites[0]?.id || ''
  const setSiteId = (value: string) => update('siteId', value)
  const setFrom = (value: string) => update('from', value)
  const setTo = (value: string) => update('to', value)
  const setGroupBy = (value: KpiGroupBy) => update('groupBy', value)
  const setCompare = (value: KpiCompareMode) => update('compare', value)
  const setPeriod = (value: KpiPeriodMode) => update('period', value)
  const setMatrixMetric = (value: KpiMatrixMetric) => update('metric', value)
  return { sites: knownSites, siteId: selectedSiteId, isActiveSite: selectedSiteId === session.data?.activeSiteId, from, to, groupBy, canGroupByMechanic, personReportOff: hasMechanicRight && personReportOff, compare, period, matrixMetric, setSiteId, setFrom, setTo, setGroupBy, setCompare, setPeriod, setMatrixMetric }
}

/** File name carries the report info (site, range) that is no longer a data row in the CSV. */
function kpiCsvFileName(kind: 'work' | 'stock', siteCode: string, report: WorkshopKpiReport): string {
  const site = siteCode.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  return ['workshop-kpis', kind, site, report.meta.from, report.meta.to].filter(Boolean).join('_') + '.csv'
}

function useKpiCsvExport(report: WorkshopKpiReport | undefined, metric: KpiMatrixMetric, siteCode: string) {
  const { t } = useTranslation(['reports', 'common'])
  const exportWork = useCallback(() => {
    if (report) downloadCsv(serializeKpiExport(report, metric, t), kpiCsvFileName('work', siteCode, report))
  }, [report, metric, siteCode, t])
  const exportStock = useCallback(() => {
    if (report) downloadCsv(serializeWorkshopKpiStockCsv(report, t), kpiCsvFileName('stock', siteCode, report))
  }, [report, siteCode, t])
  const { t: reportsT } = useTranslation('reports')
  const access = useActionAccess()
  const actions = createWorkshopKpiExportActions(reportsT)
  // Cmd+K opens the page with `?action=<id>`; wait for access and the report, then run it with the page button's gate.
  useActionParamDispatch((actionId) => {
    const action = [actions.exportWork, actions.exportStock].find((item) => item.id === actionId)
    if (!action) return false
    if (!access.ready || !report) return false
    if (action.isAllowed(access)) (action === actions.exportWork ? exportWork : exportStock)()
    return true
  })
  return { exportWork, exportStock }
}

function KpiExportMenu({ disabled, showStock, onExportWork, onExportStock }: { disabled: boolean; showStock: boolean; onExportWork: () => void; onExportStock: () => void }) {
  const { t } = useTranslation('reports')
  const actions = createWorkshopKpiExportActions(t)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button disabled={disabled}>
          <Download className="mr-2 h-4 w-4" />
          {t('workshopKpi.exportCsv')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem className="min-h-11" data-action-id={actions.exportWork.id} onSelect={onExportWork}>
          {t('workshopKpi.exportWork')}
        </DropdownMenuItem>
        {showStock ? (
          <DropdownMenuItem className="min-h-11" data-action-id={actions.exportStock.id} onSelect={onExportStock}>
            {t('workshopKpi.exportStock')}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default function WorkshopKpiReportsPage() {
  const { t } = useTranslation(['reports', 'common'])
  useEffect(() => {
    void ensureNamespaceLoaded('reports')
  }, [])

  const state = useKpiFilterState()
  const { siteId: selectedSiteId, from, to, groupBy, compare, period, matrixMetric } = state
  const sites = state.sites
  const report = useWorkshopKpiReport(kpiFilters(selectedSiteId, from, to, groupBy, period), true, { mechanicDetail: state.canGroupByMechanic })
  const { range, previousReport, isError: compareFailed, retry: retryCompare } = useKpiComparison({ siteId: selectedSiteId, from, to, groupBy }, compare, state.canGroupByMechanic)
  const missingValue = t('common:placeholders.missing')
  const siteCode = sites.find((site) => site.id === selectedSiteId)?.code ?? ''
  const { exportWork, exportStock } = useKpiCsvExport(report.data, matrixMetric, siteCode)
  const showStockValues = can(useAccess(), 'stock.cost.read')

  return (
    <KpiTargetsProvider siteId={selectedSiteId}>
    <div className={cn('space-y-6', PHONE_TOUCH_CONTROLS)}>
      <PageHeader
        className="mb-0"
        title={t('workshopKpi.pageTitle')}
        actions={
          <KpiExportMenu disabled={!report.data} showStock={showStockValues} onExportWork={exportWork} onExportStock={exportStock} />
        }
      />
      <KpiFilters
        sites={sites}
        siteId={selectedSiteId}
        from={from}
        to={to}
        groupBy={groupBy}
        canGroupByMechanic={state.canGroupByMechanic}
        period={period}
        compare={compare}
        onSiteChange={state.setSiteId}
        onFromChange={state.setFrom}
        onToChange={state.setTo}
        onGroupByChange={state.setGroupBy}
        onPeriodChange={state.setPeriod}
        onCompareChange={state.setCompare}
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
      <KpiPersonNotice report={report.data} disabled={state.personReportOff} />
      <KpiTiles totals={report.data?.totals} previousTotals={previousReport?.totals} isLoading={report.isLoading} isError={report.isError} missing={missingValue} />
      {report.data && <ReportTargetMissingHint siteId={selectedSiteId} />}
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
      {showStockValues && <PartsTurnoverCard report={report.data} missing={missingValue} />}
    </div>
    </KpiTargetsProvider>
  )
}
