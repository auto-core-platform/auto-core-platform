import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { formatKpiPeriod, money, number } from './workshop-kpi-format'

type Totals = WorkshopKpiReport['totals']

function Tile({ label, value, failed, testId }: { label: string; value: string; failed: boolean; testId: string }) {
  const { t } = useTranslation('reports')
  return (
    <div className="rounded-xl border bg-card p-4" data-testid={testId}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={failed ? 'mt-1 text-lg font-semibold text-destructive' : 'mt-1 text-2xl font-semibold tabular-nums'}>
        {failed ? t('workshopKpi.tiles.error') : value}
      </p>
    </div>
  )
}

/** Core figures from the API total row, shown above the table; a load error is shown as such, never as 0 or a dash. */
export function KpiTiles({
  totals,
  isLoading,
  isError,
  missing,
}: {
  totals: Totals | undefined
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
  const items = [
    ['utilisation', t('workshopKpi.tiles.utilisation'), number(totals?.utilisation_percent, ' %', missing)],
    ['productivity', t('workshopKpi.tiles.productivity'), number(totals?.productivity_percent, ' %', missing)],
    ['sold', t('workshopKpi.tiles.sold'), number(totals?.sold_hours, ' h', missing)],
    ['laborNet', t('workshopKpi.tiles.laborNet'), money(totals?.labor_net_revenue, missing)],
    ['orders', t('workshopKpi.tiles.orders'), String(totals?.closed_orders ?? missing)],
  ] as const
  return (
    <section aria-label={t('workshopKpi.tiles.title')} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map(([key, label, value]) => (
        <Tile key={key} testId={`kpi-tile-${key}`} label={label} value={value} failed={isError} />
      ))}
    </section>
  )
}

function CardValue({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-base font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

/** Narrow screens: one card per row with the core values, no sideways scrolling. */
export function LaborCards({ report, isLoading, missing }: { report: WorkshopKpiReport | undefined; isLoading: boolean; missing: string }) {
  const { t } = useTranslation('reports')
  if (isLoading || !report?.data.length) return null
  const label = {
    utilisation: t('workshopKpi.laborPerformance.columns.utilisation'),
    productivity: t('workshopKpi.laborPerformance.columns.productivity'),
    sold: t('workshopKpi.laborPerformance.columns.sold'),
    laborNet: t('workshopKpi.laborPerformance.columns.laborNet'),
    orders: t('workshopKpi.laborPerformance.columns.orders'),
  }
  return (
    <ul className="space-y-3 xl:hidden" data-testid="kpi-mechanic-cards">
      {report.data.map((row) => (
        <li key={row.key} className="rounded-lg border p-3" data-testid="kpi-mechanic-card">
          <p className="font-medium">
            {row.mechanic_name ?? t('workshopKpi.total')}
            {row.mechanic_inactive && <Badge variant="secondary" className="ml-2">{t('workshopKpi.inactive')}</Badge>}
          </p>
          <p className="text-xs text-muted-foreground">{formatKpiPeriod(row.period)}</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
            <CardValue label={label.utilisation} value={number(row.utilisation_percent, ' %', missing)} />
            <CardValue label={label.productivity} value={number(row.productivity_percent, ' %', missing)} />
            <CardValue label={label.sold} value={number(row.sold_hours, ' h', missing)} />
            <CardValue label={label.laborNet} value={money(row.labor_net_revenue, missing)} />
            <CardValue label={label.orders} value={String(row.closed_orders)} />
          </dl>
        </li>
      ))}
    </ul>
  )
}
