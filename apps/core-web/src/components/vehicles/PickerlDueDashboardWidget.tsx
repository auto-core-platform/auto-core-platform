import { useTranslation } from 'react-i18next'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { usePickerlDueList } from '@/api/vehicles'
import {
  DashboardDueWindowsCard,
  DashboardDueWindowTile,
  DUE_CARD_WINDOWS,
} from '@/components/dashboard/DashboardDueWindowsCard'

function PickerlDueTile({ window }: { window: (typeof DUE_CARD_WINDOWS)[number] }) {
  const { t } = useTranslation('vehicles')
  const { data, isLoading, isError, refetch } = usePickerlDueList({ window, exclude_unknown: 'true', page: 1, pageSize: 1 }, { cardTimeout: true })

  return (
    <DashboardDueWindowTile
      to={`/vehicles/pickerl-due?filter_window=${window}`}
      name={t('dashboardWidgets.pickerlDueTitle', { count: window })}
      days={window}
      count={data?.meta?.total ?? 0}
      isLoading={isLoading}
      isError={isError}
      onRetry={() => void refetch()}
    />
  )
}

function PickerlDueDashboardWidgetContent() {
  const { t } = useTranslation('vehicles')
  return (
    <DashboardDueWindowsCard title={t('dashboardWidgets.pickerlDueCardTitle')}>
      {DUE_CARD_WINDOWS.map((window) => (
        <PickerlDueTile key={window} window={window} />
      ))}
    </DashboardDueWindowsCard>
  )
}

export function PickerlDueDashboardWidget() {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['vehicles'])
  if (bundleStatus !== 'ready') {
    return null
  }
  return <PickerlDueDashboardWidgetContent />
}
