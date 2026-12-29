import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { InfoHint } from '@/components/ui/info-hint'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { KpiDelta, deltaValue, previousRowFor, type KpiDeltaMetric } from './workshop-kpi-compare'
import { KpiPersonBadges } from './workshop-kpi-person-badges'
import { OpenEntriesCell } from './workshop-kpi-open-entries'
import { KpiRowTargetBadge } from './workshop-kpi-targets'
import { ClockedRatioValue } from './workshop-kpi-thin-value'
import { formatKpiPeriod, hasAttendanceData, KPI_UNASSIGNED_ROW_KEY, money, number, splitKpiRows } from './workshop-kpi-format'

export type UnassignedOrders = WorkshopKpiReport['meta']['unassigned_orders']

const MAX_UNASSIGNED_ORDER_LINKS = 5

/** Label of the "without mechanic" row with links to the orders to assign; shared by table and cards. */
export function UnassignedRowName({ orders }: { orders: UnassignedOrders }) {
  const { t } = useTranslation(['reports', 'common'])
  const [expanded, setExpanded] = useState(false)
  const visible = expanded ? orders : orders.slice(0, MAX_UNASSIGNED_ORDER_LINKS)
  const hidden = orders.length - visible.length

  return (
    <div data-testid="kpi-unassigned-row-name">
      <span>{t('workshopKpi.unassignedRow.label')}</span>
      {orders.length > 0 && (
        <div className="flex flex-wrap gap-x-3 text-xs">
          <span className="self-center">{t('workshopKpi.unassignedRow.assign', { count: orders.length })}:</span>
          {visible.map((order) => (
            <Link
              key={order.id}
              to={`/workshop/orders/${order.id}`}
              className="inline-flex min-h-11 items-center text-primary underline"
            >
              {order.order_number}
            </Link>
          ))}
          {hidden > 0 && (
            <button type="button" className="inline-flex min-h-11 items-center text-primary underline" onClick={() => setExpanded(true)}>
              +{hidden}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

type Totals = WorkshopKpiReport['totals']

function Tile({ label, value, failed, testId, delta, hint }: { label: string; value: ReactNode; failed: boolean; testId: string; delta?: ReactNode; hint?: string }) {
  const { t } = useTranslation('reports')
  return (
    <div className="min-w-0 rounded-xl border bg-card p-4" data-testid={testId}>
      <div className="flex items-center gap-1 text-sm text-muted-foreground">
        <p>{label}</p>
        {hint && (
          <InfoHint label={t('workshopKpi.laborPerformance.hintLabel', { column: label })} data-testid={`${testId}-hint`}>
            {hint}
          </InfoHint>
        )}
      </div>
      <p className={failed ? 'mt-1 text-lg font-semibold text-destructive' : 'mt-1 break-words text-xl font-semibold tabular-nums sm:text-2xl'}>
        {failed ? t('workshopKpi.tiles.error') : value}
      </p>
      {!failed && delta}
    </div>
  )
}

/** Core figures from the API total row, shown above the table; a load error is shown as such, never as 0 or a dash. */
export function KpiTiles({
  totals,
  previousTotals,
  isLoading,
  isError,
  missing,
}: {
  totals: Totals | undefined
  previousTotals: Totals | undefined
  isLoading: boolean
  isError: boolean
  missing: string
}) {
  const { t } = useTranslation('reports')
  if (isLoading && !isError) {
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="kpi-tiles-loading">
        {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
      </div>
    )
  }
  const failed = isError || !totals
  if (failed && !isError) return null
  const hints: Partial<Record<string, string>> = {
    utilisation: t('workshopKpi.laborPerformance.hints.utilisation'),
    productivity: t('workshopKpi.laborPerformance.hints.productivity'),
    sold: t('workshopKpi.laborPerformance.hints.sold'),
    laborNet: t('workshopKpi.laborPerformance.hints.laborNet'),
    orders: t('workshopKpi.laborPerformance.hints.orders'),
  }
  const items = [
    ['utilisation', t('workshopKpi.tiles.utilisation'), number(totals?.utilisation_percent, ' %', missing)],
    ['productivity', t('workshopKpi.tiles.productivity'), <ClockedRatioValue hidden={totals?.figures_hidden} key="p" value={totals?.productivity_percent} formatted={number(totals?.productivity_percent, ' %', missing)} missing={missing} />],
    ['sold', t('workshopKpi.tiles.sold'), number(totals?.sold_hours, ' h', missing)],
    totals?.figures_hidden
      ? (['netRevenue', t('workshopKpi.tiles.netRevenue'), money(totals.net_revenue, missing)] as const)
      : (['laborNet', t('workshopKpi.tiles.laborNet'), money(totals?.labor_net_revenue, missing)] as const),
    ['orders', t('workshopKpi.tiles.orders'), String(totals?.closed_orders ?? missing)],
  ] as const
  return (
    <section aria-label={t('workshopKpi.tiles.title')} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map(([key, label, value]) => (
        <Tile
          key={key}
          testId={`kpi-tile-${key}`}
          label={label}
          hint={hints[key]}
          value={value}
          failed={isError}
          delta={totals && key !== 'orders' && key !== 'netRevenue' ? <><KpiDelta metric={key} diff={deltaValue(key, totals, previousTotals)} />{(key === 'utilisation' || key === 'productivity') && <KpiRowTargetBadge metric={key} value={totals[`${key}_percent`]} />}</> : null}
        />
      ))}
    </section>
  )
}

function CardValue({ label, value, delta }: { label: string; value: ReactNode; delta?: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-base font-semibold tabular-nums">{value}{delta}</dd>
    </div>
  )
}

function AttendanceHintItems() {
  const { t } = useTranslation('reports')
  return (
    <>
      <li>{t('workshopKpi.laborPerformance.hints.attended')}</li>
      <li>{t('workshopKpi.laborPerformance.hints.presenceUtilisation')}</li>
      <li>{t('workshopKpi.laborPerformance.hints.missingDays')}</li>
    </>
  )
}

/** Narrow screens: one card per row with the core values, no sideways scrolling; also carries the loading and empty state the hidden table would show. */
export function LaborCards({ report, previousReport, isLoading, missing }: { report: WorkshopKpiReport | undefined; previousReport: WorkshopKpiReport | undefined; isLoading: boolean; missing: string }) {
  const { t } = useTranslation('reports')
  if (isLoading) {
    return (
      <div className="space-y-3 xl:hidden" data-testid="kpi-mechanic-cards-loading">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 rounded-lg" />)}
      </div>
    )
  }
  if (!report?.data.length) {
    return (
      <div className="xl:hidden" data-testid="kpi-mechanic-cards-empty">
        <Empty className="p-4 md:p-4">
          <EmptyDescription>{t('workshopKpi.laborPerformance.empty')}</EmptyDescription>
        </Empty>
      </div>
    )
  }
  const { rows, periodGrouped } = splitKpiRows(report)
  const showAttendance = hasAttendanceData(report)
  const label = {
    utilisation: t('workshopKpi.laborPerformance.columns.utilisation'),
    productivity: t('workshopKpi.laborPerformance.columns.productivity'),
    sold: t('workshopKpi.laborPerformance.columns.sold'),
    clocked: t('workshopKpi.laborPerformance.columns.clocked'),
    laborNet: t('workshopKpi.laborPerformance.columns.laborNet'),
    partsNet: t('workshopKpi.laborPerformance.columns.partsNet'),
    feesNet: t('workshopKpi.laborPerformance.columns.feesNet'),
    orders: t('workshopKpi.laborPerformance.columns.orders'),
    attended: t('workshopKpi.laborPerformance.columns.attended'),
    presenceUtilisation: t('workshopKpi.laborPerformance.columns.presenceUtilisation'),
    missingDays: t('workshopKpi.laborPerformance.columns.missingDays'),
    openTimes: t('workshopKpi.laborPerformance.columns.openTimes'),
    effectiveHourlyRate: t('workshopKpi.laborPerformance.columns.effectiveHourlyRate'),
    revenuePerClockedHour: t('workshopKpi.laborPerformance.columns.revenuePerClockedHour'),
  }
  return (
    <div className="xl:hidden">
    <div className="mb-2 flex items-center gap-1 text-sm text-muted-foreground">
      <span>{t('workshopKpi.laborPerformance.cardsFormulas')}</span>
      <InfoHint label={t('workshopKpi.laborPerformance.cardsHintLabel')} data-testid="kpi-cards-hint">
        <ul className="space-y-1">
          <li>{t('workshopKpi.laborPerformance.hints.utilisation')}</li>
          <li>{t('workshopKpi.laborPerformance.hints.productivity')}</li>
          <li>{t('workshopKpi.laborPerformance.hints.sold')}</li>
          <li>{t('workshopKpi.laborPerformance.hints.clocked')}</li>
          <li>{t('workshopKpi.laborPerformance.hints.available')}</li>
          <li>{t('workshopKpi.laborPerformance.hints.openTimes')}</li>
          <li>{t('workshopKpi.laborPerformance.hints.avgNetPerOrder')}</li>
          {showAttendance && <AttendanceHintItems />}
        </ul>
      </InfoHint>
    </div>
    <ul className="space-y-3" data-testid="kpi-mechanic-cards">
      {rows.map((row) => {
        const period = formatKpiPeriod(row.period, row)
        const unassigned = row.key === KPI_UNASSIGNED_ROW_KEY
        const previous = previousRowFor(row, previousReport, report.meta.groupBy)
        const delta = (metric: KpiDeltaMetric) => <KpiDelta metric={metric} diff={deltaValue(metric, row, previous)} />
        const title = periodGrouped ? period : (row.mechanic_name ?? t('workshopKpi.totalPeriod'))
        return (
          <li key={row.key} className="rounded-lg border p-3" data-testid="kpi-mechanic-card">
            <div className="font-medium">
              {unassigned ? <UnassignedRowName orders={report.meta.unassigned_orders} /> : title}
              <KpiPersonBadges row={row} />
            </div>
            {!periodGrouped && !unassigned && <p className="text-xs text-muted-foreground">{period}</p>}
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
              <CardValue label={label.utilisation} value={number(row.utilisation_percent, ' %', missing)} delta={<>{delta('utilisation')}<KpiRowTargetBadge metric="utilisation" value={row.utilisation_percent} /></>} />
              <CardValue label={label.productivity} value={<ClockedRatioValue hidden={row.figures_hidden} value={row.productivity_percent} formatted={number(row.productivity_percent, ' %', missing)} missing={missing} />} delta={<>{delta('productivity')}<KpiRowTargetBadge metric="productivity" value={row.productivity_percent} /></>} />
              <CardValue label={label.sold} value={number(row.sold_hours, ' h', missing)} delta={delta('sold')} />
              <CardValue label={label.clocked} value={number(row.clocked_hours, ' h', missing)} />
              <CardValue label={label.laborNet} value={money(row.labor_net_revenue, missing)} delta={delta('laborNet')} />
              <CardValue label={label.partsNet} value={money(row.parts_net_revenue, missing)} />
              <CardValue label={label.feesNet} value={money(row.fees_net_revenue, missing)} />
              {showAttendance && (
                <>
                  <CardValue label={label.attended} value={number(row.attended_hours, ' h', missing)} />
                  <CardValue label={label.presenceUtilisation} value={number(row.presence_utilisation_percent, ' %', missing)} />
                  <CardValue label={label.missingDays} value={row.missing_attendance_days ?? missing} />
                </>
              )}
              {row.figures_hidden && <CardValue label={t('workshopKpi.laborPerformance.columns.netRevenue')} value={money(row.net_revenue, missing)} />}
              <CardValue label={label.orders} value={String(row.closed_orders)} />
              <CardValue
                label={label.openTimes}
                value={<OpenEntriesCell row={row} entries={report.open_labor_entries} timezone={report.meta.timezone} />}
              />
              <CardValue label={label.effectiveHourlyRate} value={money(row.effective_hourly_rate, missing)} />
              <CardValue label={label.revenuePerClockedHour} value={<ClockedRatioValue hidden={row.figures_hidden} value={row.revenue_per_clocked_hour} formatted={money(row.revenue_per_clocked_hour, missing)} missing={missing} />} />
            </dl>
          </li>
        )
      })}
    </ul>
    </div>
  )
}
