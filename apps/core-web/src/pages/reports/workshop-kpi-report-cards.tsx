import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { InfoHint } from '@/components/ui/info-hint'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { Table, TableBody, TableFooter, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { Link } from 'react-router-dom'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDate, formatIsoDateOnly, formatNumber } from '@/lib/format'
import { formatKpiPeriod, hasAttendanceData, KPI_UNASSIGNED_ROW_KEY, money, number, splitKpiRows } from './workshop-kpi-format'
import { UnassignedMechanicsNotice } from './workshop-kpi-unassigned-mechanics'
import { KpiPersonBadges } from './workshop-kpi-person-badges'
import { OpenEntriesCell } from './workshop-kpi-open-entries'
import { LaborCards, UnassignedRowName } from './workshop-kpi-summary'
import { KpiRowTargetBadge } from './workshop-kpi-targets'
import { ClockedRatioValue } from './workshop-kpi-thin-value'
import type { KpiPeriodMode } from './workshop-kpi-matrix'
import { KpiDelta, deltaValue, previousRowFor, type KpiCompareMode, type KpiDeltaMetric } from './workshop-kpi-compare'

export type KpiGroupBy = 'mechanic' | 'week' | 'month'

function EmptyRow({ colSpan, children }: { colSpan: number; children: string }) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan}>
        <Empty className="p-4 md:p-4">
          <EmptyDescription>{children}</EmptyDescription>
        </Empty>
      </TableCell>
    </TableRow>
  )
}

export function KpiFilters({
  sites,
  siteId,
  from,
  to,
  groupBy,
  canGroupByMechanic,
  period,
  compare,
  onSiteChange,
  onFromChange,
  onToChange,
  onGroupByChange,
  onPeriodChange,
  onCompareChange,
}: {
  sites: Array<{ id: string; name: string }>
  siteId: string
  from: string
  to: string
  groupBy: KpiGroupBy
  canGroupByMechanic: boolean
  period: KpiPeriodMode
  compare: KpiCompareMode
  onSiteChange: (id: string) => void
  onFromChange: (value: string) => void
  onToChange: (value: string) => void
  onGroupByChange: (value: KpiGroupBy) => void
  onPeriodChange: (value: KpiPeriodMode) => void
  onCompareChange: (value: KpiCompareMode) => void
}) {
  const { t } = useTranslation(['reports', 'common'])

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="grid gap-1 text-sm">
        <label htmlFor="workshop-report-site">{t('workshopKpi.site')}</label>
        <Select value={siteId} onValueChange={onSiteChange}>
          <SelectTrigger id="workshop-report-site" className="w-52">
            <SelectValue placeholder={t('workshopKpi.sitePlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {sites.map((site) => (
              <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1 text-sm">
        <label htmlFor="workshop-report-from">{t('workshopKpi.from')}</label>
        <DateField id="workshop-report-from" aria-label={t('workshopKpi.from')} value={from} onChange={onFromChange} className="h-10" />
      </div>
      <div className="grid gap-1 text-sm">
        <label htmlFor="workshop-report-to">{t('workshopKpi.to')}</label>
        <DateField id="workshop-report-to" aria-label={t('workshopKpi.to')} value={to} onChange={onToChange} className="h-10" />
      </div>
      <div className="grid gap-1 text-sm">
        <label htmlFor="workshop-report-group">{t('workshopKpi.groupBy')}</label>
        <Select value={groupBy} onValueChange={(value) => onGroupByChange(value as KpiGroupBy)}>
          <SelectTrigger id="workshop-report-group" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {canGroupByMechanic && <SelectItem value="mechanic">{t('workshopKpi.groupByOptions.mechanic')}</SelectItem>}
            <SelectItem value="week">{t('workshopKpi.groupByOptions.week')}</SelectItem>
            <SelectItem value="month">{t('workshopKpi.groupByOptions.month')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {groupBy === 'mechanic' && (
        <div className="grid gap-1 text-sm">
          <label htmlFor="workshop-report-period">{t('workshopKpi.matrix.period')}</label>
          <Select value={period} onValueChange={(value) => onPeriodChange(value as KpiPeriodMode)}>
            <SelectTrigger id="workshop-report-period" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="range">{t('workshopKpi.matrix.periodOptions.range')}</SelectItem>
              <SelectItem value="week">{t('workshopKpi.matrix.periodOptions.week')}</SelectItem>
              <SelectItem value="month">{t('workshopKpi.matrix.periodOptions.month')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="grid gap-1 text-sm">
        <label htmlFor="workshop-report-compare">{t('workshopKpi.compare.label')}</label>
        <Select value={compare} onValueChange={(value) => onCompareChange(value as KpiCompareMode)}>
          <SelectTrigger id="workshop-report-compare" className="w-80 max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="previous" className="max-sm:min-h-11">{t('workshopKpi.compare.previous')}</SelectItem>
            <SelectItem value="month" className="max-sm:min-h-11">{t('workshopKpi.compare.month')}</SelectItem>
            <SelectItem value="year" className="max-sm:min-h-11">{t('workshopKpi.compare.year')}</SelectItem>
            <SelectItem value="off" className="max-sm:min-h-11">{t('workshopKpi.compare.off')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

type LaborRow = WorkshopKpiReport['data'][number]

/** With hidden figures the total revenue gets its own column, so it stays visible (AUT-3975). */
function hasHiddenFigures(report: WorkshopKpiReport | undefined): boolean {
  return Boolean(report && [report.totals, ...report.data].some((row) => row.figures_hidden))
}

type PreviousRow = LaborRow | undefined

function AttendanceCells({ row, report, missing }: { row: LaborRow; report: WorkshopKpiReport; missing: string }) {
  if (!hasAttendanceData(report)) return null
  return (
    <>
      <TableCell>{number(row.attended_hours, '', missing)}</TableCell>
      <TableCell>{number(row.presence_utilisation_percent, ' %', missing)}</TableCell>
      <TableCell>{row.missing_attendance_days ?? missing}</TableCell>
    </>
  )
}

function LaborRowCells({ row, previous, missing, periodGrouped, isTotal, report }: { row: LaborRow; previous: PreviousRow; missing: string; periodGrouped: boolean; isTotal?: boolean; report: WorkshopKpiReport }) {
  const { t } = useTranslation(['reports', 'common'])
  const delta = (metric: KpiDeltaMetric) => <KpiDelta metric={metric} diff={deltaValue(metric, row, previous)} />
  const period = formatKpiPeriod(row.period, row)
  const label = isTotal ? t('workshopKpi.totalPeriod') : row.mechanic_name
  const first = periodGrouped ? (isTotal ? `${label} · ${period}` : period) : label
  const FirstCell = isTotal ? TableHead : TableCell
  const unassigned = row.key === KPI_UNASSIGNED_ROW_KEY

  return (
    <>
      <FirstCell {...(isTotal ? { scope: 'row' as const, className: 'h-auto whitespace-nowrap text-foreground' } : { className: 'whitespace-nowrap' })}>
        {unassigned ? (
          <UnassignedRowName orders={report.meta.unassigned_orders} />
        ) : (
          <>
            {first}
            <KpiPersonBadges row={row} />
          </>
        )}
      </FirstCell>
      {!periodGrouped && <TableCell>{period}</TableCell>}
      <TableCell>{number(row.utilisation_percent, ' %', missing)}<KpiRowTargetBadge metric="utilisation" value={row.utilisation_percent} />{delta('utilisation')}</TableCell>
      <TableCell><ClockedRatioValue hidden={row.figures_hidden} value={row.productivity_percent} formatted={number(row.productivity_percent, ' %', missing)} missing={missing} /><KpiRowTargetBadge metric="productivity" value={row.productivity_percent} />{delta('productivity')}</TableCell>
      <TableCell>{number(row.sold_hours, '', missing)}{delta('sold')}</TableCell>
      <TableCell>{money(row.labor_net_revenue, missing)}{delta('laborNet')}</TableCell>
      <TableCell>{money(row.parts_net_revenue, missing)}</TableCell>
      <TableCell>{money(row.fees_net_revenue, missing)}</TableCell>
      {hasHiddenFigures(report) && <TableCell>{money(row.net_revenue, missing)}</TableCell>}
      <TableCell>{row.closed_orders}</TableCell>
      <TableCell>{money(row.average_net_revenue_per_order, missing)}</TableCell>
      <TableCell>{money(row.effective_hourly_rate, missing)}</TableCell>
      <TableCell><ClockedRatioValue hidden={row.figures_hidden} value={row.revenue_per_clocked_hour} formatted={money(row.revenue_per_clocked_hour, missing)} missing={missing} /></TableCell>
      <TableCell>{number(row.available_hours, '', missing)}</TableCell>
      <TableCell>{number(row.clocked_hours, '', missing)}</TableCell>
      <AttendanceCells row={row} report={report} missing={missing} />
      <TableCell>
        <OpenEntriesCell row={row} entries={report.open_labor_entries} timezone={report.meta.timezone} />
      </TableCell>
    </>
  )
}

function LaborBody({
  report,
  previousReport,
  isLoading,
  missing,
  cols,
}: {
  report: WorkshopKpiReport | undefined
  previousReport: WorkshopKpiReport | undefined
  isLoading: boolean
  missing: string
  cols: number
}) {
  const { t } = useTranslation(['reports', 'common'])

  if (isLoading) return <TableSkeleton cols={cols} />
  if (!report?.data.length) return <EmptyRow colSpan={cols}>{t('workshopKpi.laborPerformance.empty')}</EmptyRow>
  const { rows, periodGrouped } = splitKpiRows(report)

  return rows.map((row) => (
    <TableRow key={row.key}>
      <LaborRowCells row={row} previous={previousRowFor(row, previousReport, report.meta.groupBy)} missing={missing} periodGrouped={periodGrouped} report={report} />
    </TableRow>
  ))
}

type ReportsT = TFunction<['reports', 'common']>

function laborColumn(t: ReportsT, key: string, label: string, hint?: string) {
  return { key, label, hint: hint ?? null, hintLabel: t('workshopKpi.laborPerformance.hintLabel', { column: label }) }
}

function attendanceHeadings(t: ReportsT) {
  return [
    laborColumn(t, 'attended', t('workshopKpi.laborPerformance.columns.attended'), t('workshopKpi.laborPerformance.hints.attended')),
    laborColumn(t, 'presenceUtilisation', t('workshopKpi.laborPerformance.columns.presenceUtilisation'), t('workshopKpi.laborPerformance.hints.presenceUtilisation')),
    laborColumn(t, 'missingDays', t('workshopKpi.laborPerformance.columns.missingDays'), t('workshopKpi.laborPerformance.hints.missingDays')),
  ]
}

function laborHeadings(t: ReportsT, periodGrouped: boolean, showAttendance: boolean, showNetRevenue: boolean) {
  return [
    ...(periodGrouped ? [] : [laborColumn(t, 'mechanic', t('workshopKpi.laborPerformance.columns.mechanic'))]),
    laborColumn(t, 'period', t('workshopKpi.laborPerformance.columns.period')),
    laborColumn(t, 'utilisation', t('workshopKpi.laborPerformance.columns.utilisation'), t('workshopKpi.laborPerformance.hints.utilisation')),
    laborColumn(t, 'productivity', t('workshopKpi.laborPerformance.columns.productivity'), t('workshopKpi.laborPerformance.hints.productivity')),
    laborColumn(t, 'sold', t('workshopKpi.laborPerformance.columns.sold'), t('workshopKpi.laborPerformance.hints.sold')),
    laborColumn(t, 'laborNet', t('workshopKpi.laborPerformance.columns.laborNet')),
    laborColumn(t, 'partsNet', t('workshopKpi.laborPerformance.columns.partsNet')),
    laborColumn(t, 'feesNet', t('workshopKpi.laborPerformance.columns.feesNet')),
    ...(showNetRevenue ? [laborColumn(t, 'netRevenue', t('workshopKpi.laborPerformance.columns.netRevenue'))] : []),
    laborColumn(t, 'orders', t('workshopKpi.laborPerformance.columns.orders')),
    laborColumn(t, 'avgNetPerOrder', t('workshopKpi.laborPerformance.columns.avgNetPerOrder'), t('workshopKpi.laborPerformance.hints.avgNetPerOrder')),
    laborColumn(t, 'effectiveHourlyRate', t('workshopKpi.laborPerformance.columns.effectiveHourlyRate')),
    laborColumn(t, 'revenuePerClockedHour', t('workshopKpi.laborPerformance.columns.revenuePerClockedHour')),
    laborColumn(t, 'available', t('workshopKpi.laborPerformance.columns.available'), t('workshopKpi.laborPerformance.hints.available')),
    laborColumn(t, 'clocked', t('workshopKpi.laborPerformance.columns.clocked'), t('workshopKpi.laborPerformance.hints.clocked')),
    ...(showAttendance ? attendanceHeadings(t) : []),
    laborColumn(t, 'openTimes', t('workshopKpi.laborPerformance.columns.openTimes'), t('workshopKpi.laborPerformance.hints.openTimes')),
  ]
}

export function LaborPerformanceCard({
  report,
  previousReport,
  isLoading,
  missing,
}: {
  report: WorkshopKpiReport | undefined
  previousReport?: WorkshopKpiReport | undefined
  isLoading: boolean
  missing: string
}) {
  const { t } = useTranslation(['reports', 'common'])
  const periodGrouped = Boolean(report && report.meta.groupBy !== 'mechanic')
  const headings = laborHeadings(t, periodGrouped, hasAttendanceData(report), hasHiddenFigures(report))
  const totals = report && report.data.length > 0 ? splitKpiRows(report).totals : null

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-1">
          <CardTitle>{t('workshopKpi.laborPerformance.title')}</CardTitle>
          <InfoHint label={t('workshopKpi.laborPerformance.rateHintLabel')} data-testid="kpi-rate-hint">
            {t('workshopKpi.laborPerformance.rateHint')}
          </InfoHint>
        </div>
      </CardHeader>
      <CardContent className="[contain:inline-size]">
        <LaborCards report={report} previousReport={previousReport} isLoading={isLoading} missing={missing} />
        <div className="hidden xl:block">
        <Table>
          <TableHeader>
            <TableRow>
              {headings.map((heading) => (
                <TableHead key={heading.key}>
                  <span className="inline-flex items-center gap-1">
                    {heading.label}
                    {heading.hint && (
                      <InfoHint label={heading.hintLabel} data-testid={`kpi-hint-${heading.key}`}>
                        {heading.hint}
                      </InfoHint>
                    )}
                  </span>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <LaborBody report={report} previousReport={previousReport} isLoading={isLoading} missing={missing} cols={headings.length} />
          </TableBody>
          {!isLoading && totals && report && (
            <TableFooter className="border-t-2 border-border font-semibold">
              <TableRow>
                <LaborRowCells row={totals} previous={previousRowFor(totals, previousReport, report.meta.groupBy)} missing={missing} periodGrouped={periodGrouped} isTotal report={report} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
        </div>
        {totals && (totals.missing_attendance_days ?? 0) > 0 && (
          <p role="status" className="mt-3 text-sm" data-testid="kpi-missing-attendance">
            {t('workshopKpi.laborPerformance.missingNote', { count: totals.missing_attendance_days })}
          </p>
        )}
        {report && <UnassignedMechanicsNotice report={report} />}
      </CardContent>
    </Card>
  )
}

type SlowMover = NonNullable<WorkshopKpiReport['parts_turnover']>['slow_movers'][number]

/** Days since the last issue; "Unbekannt" when the time before ACP is not known, "Nie" when there was none. */
export function slowMoverIssueText(part: SlowMover, t: TFunction<'reports'>): string {
  if (part.days_since_last_issue !== null) return String(part.days_since_last_issue)
  return part.last_issue_unknown ? t('workshopKpi.unknown') : t('workshopKpi.never')
}

function SlowMoverRows({ report, missing }: { report: WorkshopKpiReport | undefined; missing: string }) {
  const { t } = useTranslation(['reports', 'common'])
  const movers = report?.parts_turnover?.slow_movers ?? []

  if (movers.length === 0) return <EmptyRow colSpan={5}>{t('workshopKpi.partsTurnover.slowMoversEmpty')}</EmptyRow>

  return movers.map((part) => (
    <TableRow key={part.catalog_item_id}>
      <TableCell>{part.sku} · {part.name}</TableCell>
      <TableCell>
        {formatNumber(Number(part.quantity_on_hand), { minimumFractionDigits: 3, maximumFractionDigits: 3 })}
      </TableCell>
      <TableCell>{money(part.stock_value, missing)}</TableCell>
      <TableCell>{part.last_receipt_date ? formatIsoDateOnly(part.last_receipt_date) : t('workshopKpi.unknown')}</TableCell>
      <TableCell>{slowMoverIssueText(part, t)}</TableCell>
    </TableRow>
  ))
}

export function PartsTurnoverCard({ report, missing }: { report: WorkshopKpiReport | undefined; missing: string }) {
  const { t } = useTranslation(['reports', 'common'])
  const turnover = report?.parts_turnover

  return (
    <Card data-testid="kpi-parts-turnover">
      <CardHeader>
        <div className="flex items-center gap-1">
          <CardTitle>{t('workshopKpi.partsTurnover.title')}</CardTitle>
          <InfoHint label={t('workshopKpi.partsTurnover.hintLabel')} data-testid="kpi-hint-turnover">
            {t('workshopKpi.partsTurnover.formula')}
          </InfoHint>
        </div>
      </CardHeader>
      <CardContent>
        <p>
          {t('workshopKpi.partsTurnover.summary', {
            issuedCost: money(turnover?.issued_cost, missing),
            averageStock: money(turnover?.average_stock_value, missing),
            turnover: number(turnover?.turnover, '×', missing),
          })}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('workshopKpi.partsTurnover.issueSplit', {
            workshop: money(turnover?.workshop_issued_cost, missing),
            counter: money(turnover?.counter_issued_cost, missing),
          })}
        </p>
        {(turnover?.unvalued_stock_item_count ?? 0) > 0 && (
          <p className="mt-1 text-xs text-muted-foreground" data-testid="kpi-unvalued-stock">
            {t('workshopKpi.partsTurnover.unvaluedStock', { count: turnover?.unvalued_stock_item_count ?? 0 })}
          </p>
        )}
        <div className="mb-2 mt-5 flex items-center gap-1">
          <h3 className="text-sm font-semibold">{t('workshopKpi.partsTurnover.slowMoversTitle')}</h3>
          <InfoHint label={t('workshopKpi.partsTurnover.slowMoversHintLabel')} data-testid="kpi-hint-slow-movers">
            {t('workshopKpi.partsTurnover.slowMoversHint')}
          </InfoHint>
        </div>
        <div className="[contain:inline-size]">
          <Table className="max-sm:min-w-max max-sm:whitespace-nowrap">
            <TableHeader>
              <TableRow>
                <TableHead>{t('workshopKpi.partsTurnover.columns.article')}</TableHead>
                <TableHead>{t('workshopKpi.partsTurnover.columns.quantity')}</TableHead>
                <TableHead>{t('workshopKpi.partsTurnover.columns.stockValue')}</TableHead>
                <TableHead>{t('workshopKpi.partsTurnover.columns.stockedSince')}</TableHead>
                <TableHead>{t('workshopKpi.partsTurnover.columns.daysSinceIssue')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <SlowMoverRows report={report} missing={missing} />
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}

export function UnbilledWorkCard({ report, missing, showLink }: { report: WorkshopKpiReport | undefined; missing: string; showLink: boolean }) {
  const { t } = useTranslation('reports')
  const unbilled = report?.unbilled_work

  return (
    <Card data-testid="kpi-unbilled-work">
      <CardHeader>
        <CardTitle>{t('workshopKpi.unbilledWork.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {unbilled && unbilled.order_count > 0 ? (
          <>
            <p className="text-lg font-semibold" data-testid="kpi-unbilled-work-summary">
              {t('workshopKpi.unbilledWork.summary', {
                count: unbilled.order_count,
                hours: number(unbilled.labor_hours, '', missing),
                net: money(unbilled.estimated_net, missing),
              })}
            </p>
            <p className="text-xs text-muted-foreground">
              {t('workshopKpi.unbilledWork.note', { date: report ? formatDate(report.meta.to, { timeZone: 'UTC' }) : missing })}
            </p>
            {showLink && (
              <Link
                to={`${APP_ROUTE_PATHS.salesInvoices}?view=backlog`}
                className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
              >
                {t('workshopKpi.unbilledWork.link')}
              </Link>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t('workshopKpi.unbilledWork.empty')}</p>
        )}
      </CardContent>
    </Card>
  )
}
