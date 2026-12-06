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
import { formatPercent } from '@/lib/format'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'

const isoDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** Current month up to today, and the previous month up to the same day (capped at its last day). */
function kpiComparisonRanges(now: Date) {
  const day = now.getDate()
  const prevLastDay = new Date(now.getFullYear(), now.getMonth(), 0).getDate()
  const prevDay = Math.min(day, prevLastDay)
  return {
    day: prevDay,
    current: {
      from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
      to: isoDate(new Date(now.getFullYear(), now.getMonth(), day)),
    },
    previous: {
      from: isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      to: isoDate(new Date(now.getFullYear(), now.getMonth() - 1, prevDay)),
    },
  }
}

function percentage(value: string | null | undefined) {
  return value == null ? '—' : formatPercent(Number(value))
}

type KpiQuery = ReturnType<typeof useWorkshopKpiReport>

function WorkshopKpiBody({ current, previous, day }: { current: KpiQuery; previous: KpiQuery; day: number }) {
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
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-muted-foreground">{t('kpi.utilisation')}</p>
            <p className="font-semibold">
              {percentage(current.data.totals.utilisation_percent)}{' '}
              <span className="text-xs font-normal text-muted-foreground">
                {t('kpi.previousMonth', {
                  day,
                  value: percentage(previous.data?.totals.utilisation_percent),
                })}
              </span>
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">{t('kpi.productivity')}</p>
            <p className="font-semibold">
              {percentage(current.data.totals.productivity_percent)}{' '}
              <span className="text-xs font-normal text-muted-foreground">
                {t('kpi.previousMonth', {
                  day,
                  value: percentage(previous.data?.totals.productivity_percent),
                })}
              </span>
            </p>
          </div>
        </div>
      ) : (
        <Empty className="gap-2 p-2 md:p-2">
          <EmptyDescription>{t('kpi.empty')}</EmptyDescription>
        </Empty>
      )}
    </>
  )
}

export function WorkshopKpiDashboardWidget() {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['workshop'])
  const { t } = useTranslation('workshop')
  const sites = useMySites()
  const session = useAuthSession()
  const siteId = session.data?.activeSiteId ?? sites.data?.[0]?.id ?? ''
  const canReadReport = can(useAccess(), 'report.workshop_kpi.read')
  const ranges = kpiComparisonRanges(new Date())
  const current = useWorkshopKpiReport({ siteId, ...ranges.current, groupBy: 'mechanic' }, canReadReport)
  const previous = useWorkshopKpiReport({ siteId, ...ranges.previous, groupBy: 'mechanic' }, canReadReport)

  if (!canReadReport || bundleStatus !== 'ready') {
    return null
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('kpi.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <WorkshopKpiBody current={current} previous={previous} day={ranges.day} />
        <Link
          to="/workshop/reports/kpis"
          className="mt-4 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
        >
          {t('kpi.reportLink')}
        </Link>
      </CardContent>
    </Card>
  )
}
