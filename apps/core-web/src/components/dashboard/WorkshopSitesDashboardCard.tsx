import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useMySites, type MeSite } from '@/api/sites'
import { useWorkshopKpiReport, type WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { MANAGEMENT_LINK, ManagementCard } from '@/components/dashboard/management-card-parts'
import { Skeleton } from '@/components/ui/skeleton'
import { kpiComparisonRanges } from '@/components/workshop/workshop-kpi-ranges'
import { formatCurrency, formatDate, formatHours, formatNumber, formatPercent } from '@/lib/format'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { workshopKpiReportPath } from '@/pages/reports/workshop-kpi-url'

type Range = ReturnType<typeof kpiComparisonRanges>['current']

const optional = (value: string | number | null | undefined, format: (value: number) => string) =>
  value == null ? '—' : format(Number(value))

function SiteFigures({ totals, showRevenue }: { totals: WorkshopKpiReport['totals']; showRevenue: boolean }) {
  const { t } = useTranslation('workshop')
  const figures = [
    [t('kpi.utilisation'), optional(totals.utilisation_percent, formatPercent)],
    [t('kpi.productivity'), optional(totals.productivity_percent, formatPercent)],
    ...(showRevenue
      ? [totals.figures_hidden
        ? [t('kpi.netRevenue'), optional(totals.net_revenue, formatCurrency)]
        : [t('kpi.laborRevenue'), optional(totals.labor_net_revenue, formatCurrency)]]
      : []),
    [t('kpi.soldHours'), optional(totals.sold_hours, formatHours)],
    [t('kpi.closedOrders'), optional(totals.closed_orders, formatNumber)],
  ]
  return (
    <dl className="space-y-2">
      {figures.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-semibold">{value}</dd>
        </div>
      ))}
      {totals.figures_hidden && <p className="text-xs text-muted-foreground">{t('kpi.hidden')}</p>}
    </dl>
  )
}

function SiteColumn({ site, range, showRevenue }: { site: MeSite; range: Range; showRevenue: boolean }) {
  const filters = { siteId: site.id, ...range, groupBy: 'mechanic' } as const
  const report = useWorkshopKpiReport(filters, true, { cardTimeout: true })
  return (
    <div className="min-w-0 break-words text-sm" data-testid="workshop-site-column">
      <Link to={workshopKpiReportPath(filters)} className={`${MANAGEMENT_LINK} font-medium text-primary`}>
        {site.name}
      </Link>
      {report.isError ? (
        <DashboardCardError onRetry={() => void report.refetch()} />
      ) : report.data ? (
        <SiteFigures totals={report.data.totals} showRevenue={showRevenue} />
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
    </div>
  )
}

/** Workshop figures of every site side by side; with one site the KPI card already says it all (AUT-2862). */
export function WorkshopSitesDashboardCard() {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['workshop', 'reports'])
  const { t } = useTranslation('common')
  const access = useAccess()
  const allowed = can(access, 'report.workshop_kpi.read')
  const sites = useMySites(allowed)
  if (!allowed || bundleStatus !== 'ready' || (sites.data?.length ?? 0) < 2) return null
  const range = kpiComparisonRanges(new Date()).current
  return (
    <ManagementCard testId="dashboard-workshop-sites" title={t('dashboard.sites.title')} className="md:col-span-2">
      <p className="mb-2 text-xs text-muted-foreground">
        {t('dashboard.sites.period', { from: formatDate(range.from), to: formatDate(range.to) })}
      </p>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        {sites.data?.map((site) => (
          <SiteColumn key={site.id} site={site} range={range} showRevenue={can(access, 'report.revenue.read')} />
        ))}
      </div>
    </ManagementCard>
  )
}
