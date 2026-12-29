import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Skeleton } from '@/components/ui/skeleton'
import { useMySites } from '@/api/sites'
import { useWorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { useWorkshopKpiTargets } from '@/api/workshop-kpi-targets'
import { formatCurrency, formatHours, formatNumber, formatPercent } from '@/lib/format'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { kpiComparisonRanges } from '@/components/workshop/workshop-kpi-ranges'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { workshopKpiReportPath } from '@/pages/reports/workshop-kpi-url'
import { KpiTargetBadge, KpiTargetMissingHint, targetValues, type KpiTargetValues } from '@/pages/reports/workshop-kpi-targets'

/** "Stand: bis gestern (05.12.)" from the 2nd on; on the 1st the running day's cutoff time from the API. */
function useKpiAsOfLabel(ranges: ReturnType<typeof kpiComparisonRanges>, current: KpiQuery, previous: KpiQuery) {
  const { t } = useTranslation('workshop')
  const effectiveAt = current.data?.meta?.effective_at
  const asOf = ranges.throughYesterday
    ? t('kpi.asOfYesterday', { date: `${ranges.asOf.slice(8)}.${ranges.asOf.slice(5, 7)}.` })
    : effectiveAt && t('kpi.asOfToday', { time: effectiveAt.slice(11) })
  const comparison = current.data && !previous.isError ? t('kpi.comparisonPeriod', { day: ranges.day }) : ''
  return [asOf, comparison].filter(Boolean).join(' · ')
}

function isEmptyKpi(value: string | null | undefined) {
  return value == null || Number(value) === 0
}

/** One next step for an empty Leistungsgrad/Auslastung, only when the role may open the target (AUT-2455). */
function useKpiNextStep(totals: { utilisation_percent?: string | null; productivity_percent?: string | null } | undefined) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  if (!totals) return null
  if (isEmptyKpi(totals.productivity_percent) && can(access, 'hr.attendance.punch')) {
    return { to: APP_ROUTE_PATHS.hrClock, label: t('kpi.nextStepTime') }
  }
  if (isEmptyKpi(totals.utilisation_percent) && can(access, 'workshop.planner.read')) {
    return { to: '/workshop/planner', label: t('kpi.nextStepPlanner') }
  }
  return null
}

function percentage(value: string | null | undefined) {
  return value == null ? '—' : formatPercent(Number(value))
}

function amount(value: string | null | undefined) {
  return value == null ? '—' : formatCurrency(Number(value))
}

function hours(value: string | null | undefined) {
  return value == null ? '—' : formatHours(Number(value))
}

function count(value: number | null | undefined) {
  return value == null ? '—' : formatNumber(value)
}

type KpiQuery = ReturnType<typeof useWorkshopKpiReport>
type KpiLinks = { current: string; previous: string }

const VALUE_LINK = 'inline-flex min-h-6 min-w-6 items-center underline-offset-4 hover:underline max-sm:min-h-11 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

function KpiNextStep({ totals }: { totals: Parameters<typeof useKpiNextStep>[0] }) {
  const nextStep = useKpiNextStep(totals)
  if (!nextStep) return null
  return (
    <Link
      to={nextStep.to}
      data-testid="kpi-next-step"
      className="mt-3 flex text-sm font-medium text-primary underline-offset-4 hover:underline max-sm:min-h-11 max-sm:items-center pointer-coarse:min-h-11 pointer-coarse:items-center"
    >
      {nextStep.label}
    </Link>
  )
}

function KpiMetric({
  label,
  value,
  previous,
  previousValue,
  links,
  badge,
}: {
  label: string
  value: string
  previous: KpiQuery
  previousValue: string
  links: KpiLinks
  badge?: ReactNode
}) {
  const { t } = useTranslation('workshop')
  return (
    <div>
      <p className="text-muted-foreground">{label}</p>
      <p className="font-semibold">
        <Link to={links.current} className={VALUE_LINK}>
          {value}
        </Link>{' '}
        {previous.isError ? null : (
          <Link to={links.previous} className={`text-xs font-normal text-muted-foreground ${VALUE_LINK}`}>
            {t('kpi.previousValue', { value: previousValue })}
          </Link>
        )}
      </p>
      {badge}
    </div>
  )
}

function KpiMetrics({ data, previous, links, showRevenue, targets }: { data: NonNullable<KpiQuery['data']>; previous: KpiQuery; links: KpiLinks; showRevenue: boolean; targets: KpiTargetValues }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="grid grid-cols-2 gap-3 text-sm">
      <KpiMetric
        label={t('kpi.utilisation')}
        value={percentage(data.totals.utilisation_percent)}
        previous={previous}
        previousValue={percentage(previous.data?.totals.utilisation_percent)}
        links={links}
        badge={<KpiTargetBadge metric="utilisation" value={data.totals.utilisation_percent} target={targets.utilisation} />}
      />
      <KpiMetric
        label={t('kpi.productivity')}
        value={percentage(data.totals.productivity_percent)}
        previous={previous}
        previousValue={percentage(previous.data?.totals.productivity_percent)}
        links={links}
        badge={<KpiTargetBadge metric="productivity" value={data.totals.productivity_percent} target={targets.productivity} />}
      />
      {showRevenue ? (
        <KpiMetric
          label={t(data.totals.figures_hidden ? 'kpi.netRevenue' : 'kpi.laborRevenue')}
          value={amount(data.totals.figures_hidden ? data.totals.net_revenue : data.totals.labor_net_revenue)}
          previous={previous}
          previousValue={amount(data.totals.figures_hidden ? previous.data?.totals.net_revenue : previous.data?.totals.labor_net_revenue)}
          links={links}
        />
      ) : null}
      <KpiMetric
        label={t('kpi.soldHours')}
        value={hours(data.totals.sold_hours)}
        previous={previous}
        previousValue={hours(previous.data?.totals.sold_hours)}
        links={links}
      />
      <KpiMetric
        label={t('kpi.closedOrders')}
        value={count(data.totals.closed_orders)}
        previous={previous}
        previousValue={count(previous.data?.totals.closed_orders)}
        links={links}
      />
      {data.totals.figures_hidden ? (
        <p className="col-span-2 text-xs text-muted-foreground" data-testid="kpi-card-hidden">{t('kpi.hidden')}</p>
      ) : null}
      {previous.isError ? (
        <div className="col-span-2">
          <DashboardCardError
            showPlaceholder={false}
            message={t('kpi.previousMonthFailed')}
            onRetry={() => void previous.refetch()}
          />
        </div>
      ) : null}
    </div>
  )
}

function WorkshopKpiBody({ current, previous, links, showRevenue, targets }: { current: KpiQuery; previous: KpiQuery; links: KpiLinks; showRevenue: boolean; targets: KpiTargetValues }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {current.isLoading ? (
        <div className="grid grid-cols-2 gap-3">
          <span className="sr-only">{t('kpi.loading')}</span>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : current.isError ? (
        <DashboardCardError
          onRetry={() => {
            void current.refetch()
            if (previous.isError) void previous.refetch()
          }}
        />
      ) : current.data ? (
        <KpiMetrics data={current.data} previous={previous} links={links} showRevenue={showRevenue} targets={targets} />
      ) : (
        <Empty className="gap-2 p-2 md:p-2">
          <EmptyDescription>{t('kpi.empty')}</EmptyDescription>
        </Empty>
      )}
    </>
  )
}

export function WorkshopKpiDashboardWidget() {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['workshop', 'reports'])
  const { t } = useTranslation('workshop')
  const sites = useMySites()
  const session = useAuthSession()
  const siteId = session.data?.activeSiteId ?? sites.data?.[0]?.id ?? ''
  const access = useAccess()
  const canReadReport = can(access, 'report.workshop_kpi.read')
  const showRevenue = can(access, 'report.revenue.read')
  const ranges = kpiComparisonRanges(new Date())
  const current = useWorkshopKpiReport({ siteId, ...ranges.current, groupBy: 'mechanic' }, canReadReport, { cardTimeout: true })
  const previous = useWorkshopKpiReport({ siteId, ...ranges.previous, groupBy: 'mechanic' }, canReadReport, { cardTimeout: true })

  const asOfLabel = useKpiAsOfLabel(ranges, current, previous)

  const targets = targetValues(useWorkshopKpiTargets(siteId, canReadReport).data)
  const links = {
    current: workshopKpiReportPath({ siteId, ...ranges.current, groupBy: 'mechanic', compare: 'month' }),
    previous: workshopKpiReportPath({ siteId, ...ranges.previous, groupBy: 'mechanic' }),
  }

  if (!canReadReport || bundleStatus !== 'ready') {
    return null
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium text-muted-foreground">{t('kpi.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {asOfLabel ? (
          <p className="mb-2 text-xs text-muted-foreground" data-testid="kpi-as-of">
            {asOfLabel}
          </p>
        ) : null}
        <WorkshopKpiBody current={current} previous={previous} links={links} showRevenue={showRevenue} targets={targets} />
        {current.data ? <KpiTargetMissingHint targets={targets} siteId={siteId} className="mt-3" /> : null}
        <KpiNextStep totals={current.data?.totals.figures_hidden ? undefined : current.data?.totals} />
        <Link
          to={links.current}
          className="mt-4 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
        >
          {t('kpi.reportLink')}
        </Link>
      </CardContent>
    </Card>
  )
}
