import { useTranslation } from 'react-i18next'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { useGewaehrleistungDueList } from '@/api/vehicle-stock'
import {
  DashboardDueWindowsCard,
  DashboardDueWindowTile,
  DUE_CARD_WINDOWS,
} from '@/components/dashboard/DashboardDueWindowsCard'

function GewaehrleistungDueTile({ window }: { window: (typeof DUE_CARD_WINDOWS)[number] }) {
  const { t } = useTranslation('vehicles')
  const { data, isLoading, isError, refetch } = useGewaehrleistungDueList(window, 'ACTIVE', { cardTimeout: true })

  return (
    <DashboardDueWindowTile
      to={`/vehicles/gewaehrleistung-due?days=${window}`}
      name={t('dashboardWidgets.gewaehrleistungDueTitle', { count: window })}
      days={window}
      count={data?.meta?.total ?? data?.data.length ?? 0}
      isLoading={isLoading}
      isError={isError}
      onRetry={() => void refetch()}
    />
  )
}

function GewaehrleistungDueDashboardWidgetContent() {
  const { t } = useTranslation('vehicles')
  return (
    <DashboardDueWindowsCard title={t('dashboardWidgets.gewaehrleistungDueCardTitle')}>
      {DUE_CARD_WINDOWS.map((window) => (
        <GewaehrleistungDueTile key={window} window={window} />
      ))}
    </DashboardDueWindowsCard>
  )
}

export function GewaehrleistungDueDashboardWidget() {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['vehicles'])
  if (bundleStatus !== 'ready') {
    return null
  }
  return <GewaehrleistungDueDashboardWidgetContent />
}
