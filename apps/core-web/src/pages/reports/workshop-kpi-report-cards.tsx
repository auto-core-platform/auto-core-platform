import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { Badge } from '@/components/ui/badge'
import { InfoHint } from '@/components/ui/info-hint'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { Table, TableBody, TableFooter, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { formatNumber } from '@/lib/format'
import { formatKpiPeriod, money, number, splitKpiRows } from './workshop-kpi-format'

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
  onSiteChange,
  onFromChange,
  onToChange,
  onGroupByChange,
}: {
  sites: Array<{ id: string; name: string }>
  siteId: string
  from: string
  to: string
  groupBy: KpiGroupBy
  onSiteChange: (id: string) => void
  onFromChange: (value: string) => void
  onToChange: (value: string) => void
  onGroupByChange: (value: KpiGroupBy) => void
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
            <SelectItem value="mechanic">{t('workshopKpi.groupByOptions.mechanic')}</SelectItem>
            <SelectItem value="week">{t('workshopKpi.groupByOptions.week')}</SelectItem>
            <SelectItem value="month">{t('workshopKpi.groupByOptions.month')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

type LaborRow = WorkshopKpiReport['data'][number]

function LaborRowCells({ row, missing, periodGrouped, isTotal }: { row: LaborRow; missing: string; periodGrouped: boolean; isTotal?: boolean }) {
  const { t } = useTranslation(['reports', 'common'])
  const period = formatKpiPeriod(row.period)
  const label = isTotal ? t('workshopKpi.totalPeriod') : row.mechanic_name
  const first = periodGrouped ? (isTotal ? `${label} · ${period}` : period) : label
  const FirstCell = isTotal ? TableHead : TableCell

  return (
    <>
      <FirstCell {...(isTotal ? { scope: 'row' as const, className: 'h-auto whitespace-nowrap text-foreground' } : { className: 'whitespace-nowrap' })}>
        {first}
        {row.mechanic_inactive && (
          <Badge variant="secondary" className="ml-2">{t('workshopKpi.inactive')}</Badge>
        )}
      </FirstCell>
      {!periodGrouped && <TableCell>{period}</TableCell>}
      <TableCell>{number(row.available_hours, '', missing)}</TableCell>
      <TableCell>{number(row.clocked_hours, '', missing)}</TableCell>
      <TableCell>{number(row.sold_hours, '', missing)}</TableCell>
      <TableCell>{money(row.labor_net_revenue, missing)}</TableCell>
      <TableCell>{money(row.parts_net_revenue, missing)}</TableCell>
      <TableCell>{number(row.utilisation_percent, ' %', missing)}</TableCell>
      <TableCell>{number(row.productivity_percent, ' %', missing)}</TableCell>
      <TableCell>{row.closed_orders}</TableCell>
      <TableCell>{money(row.average_net_revenue_per_order, missing)}</TableCell>
      <TableCell>{row.open_labor_entry_count}</TableCell>
    </>
  )
}

function LaborBody({ report, isLoading, missing, cols }: { report: WorkshopKpiReport | undefined; isLoading: boolean; missing: string; cols: number }) {
  const { t } = useTranslation(['reports', 'common'])

  if (isLoading) return <TableSkeleton cols={cols} />
  if (!report?.data.length) return <EmptyRow colSpan={cols}>{t('workshopKpi.laborPerformance.empty')}</EmptyRow>
  const { rows, periodGrouped } = splitKpiRows(report)

  return rows.map((row) => (
    <TableRow key={row.key}>
      <LaborRowCells row={row} missing={missing} periodGrouped={periodGrouped} />
    </TableRow>
  ))
}

type ReportsT = TFunction<['reports', 'common']>

function laborColumn(t: ReportsT, key: string, label: string, hint?: string) {
  return { key, label, hint: hint ?? null, hintLabel: t('workshopKpi.laborPerformance.hintLabel', { column: label }) }
}

function laborHeadings(t: ReportsT, periodGrouped: boolean) {
  const c = 'workshopKpi.laborPerformance.columns' as const
  const h = 'workshopKpi.laborPerformance.hints' as const
  return [
    ...(periodGrouped ? [] : [laborColumn(t, 'mechanic', t(`${c}.mechanic`))]),
    laborColumn(t, 'period', t(`${c}.period`)),
    laborColumn(t, 'available', t(`${c}.available`), t(`${h}.available`)),
    laborColumn(t, 'clocked', t(`${c}.clocked`), t(`${h}.clocked`)),
    laborColumn(t, 'sold', t(`${c}.sold`), t(`${h}.sold`)),
    laborColumn(t, 'laborNet', t(`${c}.laborNet`)),
    laborColumn(t, 'partsNet', t(`${c}.partsNet`)),
    laborColumn(t, 'utilisation', t(`${c}.utilisation`), t(`${h}.utilisation`)),
    laborColumn(t, 'productivity', t(`${c}.productivity`), t(`${h}.productivity`)),
    laborColumn(t, 'orders', t(`${c}.orders`)),
    laborColumn(t, 'avgNetPerOrder', t(`${c}.avgNetPerOrder`), t(`${h}.avgNetPerOrder`)),
    laborColumn(t, 'openTimes', t(`${c}.openTimes`), t(`${h}.openTimes`)),
  ]
}

export function LaborPerformanceCard({
  report,
  isLoading,
  missing,
}: {
  report: WorkshopKpiReport | undefined
  isLoading: boolean
  missing: string
}) {
  const { t } = useTranslation(['reports', 'common'])
  const periodGrouped = Boolean(report && report.meta.groupBy !== 'mechanic')
  const headings = laborHeadings(t, periodGrouped)
  const totals = report && report.data.length > 0 ? splitKpiRows(report).totals : null

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('workshopKpi.laborPerformance.title')}</CardTitle>
      </CardHeader>
      <CardContent className="[contain:inline-size]">
        <Table className="max-sm:min-w-max max-sm:whitespace-nowrap">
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
            <LaborBody report={report} isLoading={isLoading} missing={missing} cols={headings.length} />
          </TableBody>
          {!isLoading && totals && (
            <TableFooter className="border-t-2 border-border font-semibold">
              <TableRow>
                <LaborRowCells row={totals} missing={missing} periodGrouped={periodGrouped} isTotal />
              </TableRow>
            </TableFooter>
          )}
        </Table>
        {report && (
          <p className="mt-3 text-xs text-muted-foreground">
            {t('workshopKpi.laborPerformance.metaFooter', {
              timezone: report.meta.timezone,
              count: report.meta.unassigned_mechanic_count,
            })}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function SlowMoverRows({ report, missing }: { report: WorkshopKpiReport | undefined; missing: string }) {
  const { t } = useTranslation(['reports', 'common'])
  const movers = report?.parts_turnover.slow_movers ?? []

  if (movers.length === 0) return <EmptyRow colSpan={4}>{t('workshopKpi.partsTurnover.slowMoversEmpty')}</EmptyRow>

  return movers.map((part) => (
    <TableRow key={part.catalog_item_id}>
      <TableCell>{part.sku} · {part.name}</TableCell>
      <TableCell>
        {formatNumber(Number(part.quantity_on_hand), { minimumFractionDigits: 3, maximumFractionDigits: 3 })}
      </TableCell>
      <TableCell>{money(part.stock_value, missing)}</TableCell>
      <TableCell>{part.days_since_last_issue ?? t('workshopKpi.never')}</TableCell>
    </TableRow>
  ))
}

export function PartsTurnoverCard({ report, missing }: { report: WorkshopKpiReport | undefined; missing: string }) {
  const { t } = useTranslation(['reports', 'common'])
  const turnover = report?.parts_turnover

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-1">
          <CardTitle>{t('workshopKpi.partsTurnover.title')}</CardTitle>
          <InfoHint label={t('workshopKpi.partsTurnover.hintLabel')} data-testid="kpi-hint-turnover">
            {t('workshopKpi.partsTurnover.hint')}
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
          {t('workshopKpi.partsTurnover.unvaluedStock', { count: turnover?.unvalued_stock_item_count ?? 0 })}
        </p>
        <h3 className="mb-2 mt-5 text-sm font-semibold">{t('workshopKpi.partsTurnover.slowMoversTitle')}</h3>
        <div className="[contain:inline-size]">
          <Table className="max-sm:min-w-max max-sm:whitespace-nowrap">
            <TableHeader>
              <TableRow>
                <TableHead>{t('workshopKpi.partsTurnover.columns.article')}</TableHead>
                <TableHead>{t('workshopKpi.partsTurnover.columns.quantity')}</TableHead>
                <TableHead>{t('workshopKpi.partsTurnover.columns.stockValue')}</TableHead>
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
