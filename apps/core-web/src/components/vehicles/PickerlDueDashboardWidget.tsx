import { useTranslation } from 'react-i18next'
import { SiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { DashboardLinkCard } from '@/components/dashboard/DashboardLinkCard'
import { usePickerlDueList } from '@/api/vehicles'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Skeleton } from '@/components/ui/skeleton'

function PickerlDueDashboardWidgetContent({ window }: { window: 30 | 60 | 90 }) {
  const { t } = useTranslation('vehicles')
  const { data, isLoading, isError, refetch } = usePickerlDueList({ window, exclude_unknown: 'true', page: 1, pageSize: 1 }, { cardTimeout: true })

  const href = `/vehicles/pickerl-due?filter_window=${window}`
  return (
    <DashboardLinkCard
      to={href}
      note={<SiteScopeNote href={href} />}
      title={t('dashboardWidgets.pickerlDueTitle', { count: window })}
    >
      {isError ? (
        <DashboardCardError onRetry={() => void refetch()} />
      ) : (
        <div className="text-3xl font-bold">{isLoading ? <Skeleton className="h-9 w-12" /> : data?.meta?.total ?? 0}</div>
      )}
    </DashboardLinkCard>
  )
}

export function PickerlDueDashboardWidget({ window }: { window: 30 | 60 | 90 }) {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['vehicles'])
  if (bundleStatus !== 'ready') {
    return null
  }
  return <PickerlDueDashboardWidgetContent window={window} />
}
