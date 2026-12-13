import { useTranslation } from 'react-i18next'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { DashboardLinkCard } from '@/components/dashboard/DashboardLinkCard'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Skeleton } from '@/components/ui/skeleton'
import { useGewaehrleistungDueList, type GewaehrleistungDueWindow } from '@/api/vehicle-stock'

export type GewaehrleistungDueCardWindow = Exclude<GewaehrleistungDueWindow, 'expired'>

function GewaehrleistungDueDashboardWidgetContent({ window }: { window: GewaehrleistungDueCardWindow }) {
  const { t } = useTranslation('vehicles')
  const { data, isLoading, isError, refetch } = useGewaehrleistungDueList(window, 'ACTIVE', { cardTimeout: true })

  return (
    <DashboardLinkCard
      to={`/vehicles/gewaehrleistung-due?days=${window}`}
      title={t('dashboardWidgets.gewaehrleistungDueTitle', { count: window })}
    >
      {isError ? (
        <DashboardCardError onRetry={() => void refetch()} />
      ) : (
        <div className="text-3xl font-bold">{isLoading ? <Skeleton className="h-9 w-12" /> : data?.meta?.total ?? data?.data.length ?? 0}</div>
      )}
    </DashboardLinkCard>
  )
}

export function GewaehrleistungDueDashboardWidget({ window }: { window: GewaehrleistungDueCardWindow }) {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['vehicles'])
  if (bundleStatus !== 'ready') {
    return null
  }
  return <GewaehrleistungDueDashboardWidgetContent window={window} />
}
