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

function monthRange(offset: number) {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0)
  const format = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return { from: format(start), to: format(end) }
}

function percentage(value: string | null | undefined) {
  return value == null ? '—' : formatPercent(Number(value))
}

type KpiQuery = ReturnType<typeof useWorkshopKpiReport>

function KpiMetric({
  label,
  value,
  previous,
  previousValue,
}: {
  label: string
  value: string | null | undefined
  previous: KpiQuery
  previousValue: string | null | undefined
}) {
  const { t } = useTranslation('workshop')
  return (
    <div>
      <p className="text-muted-foreground">{label}</p>
      <p className="font-semibold">
        {percentage(value)}{' '}
        {previous.isError ? null : (
          <span className="text-xs font-normal text-muted-foreground">
            {t('kpi.previousMonth', { value: percentage(previousValue) })}
          </span>
        )}
      </p>
    </div>
  )
}

function WorkshopKpiBody({ current, previous }: { current: KpiQuery; previous: KpiQuery }) {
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
          <KpiMetric
            label={t('kpi.utilisation')}
            value={current.data.totals.utilisation_percent}
            previous={previous}
            previousValue={previous.data?.totals.utilisation_percent}
          />
          <KpiMetric
            label={t('kpi.productivity')}
            value={current.data.totals.productivity_percent}
            previous={previous}
            previousValue={previous.data?.totals.productivity_percent}
          />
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
  const current = useWorkshopKpiReport({ siteId, ...monthRange(0), groupBy: 'mechanic' }, canReadReport, { cardTimeout: true })
  const previous = useWorkshopKpiReport({ siteId, ...monthRange(-1), groupBy: 'mechanic' }, canReadReport, { cardTimeout: true })

  if (!canReadReport || bundleStatus !== 'ready') {
    return null
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('kpi.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <WorkshopKpiBody current={current} previous={previous} />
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
