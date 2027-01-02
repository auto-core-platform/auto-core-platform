import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { SiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { usePickerlDueList } from '@/api/vehicles'
import {
  DashboardDueWindowsCard,
  DashboardDueWindowTile,
  DUE_CARD_WINDOWS,
} from '@/components/dashboard/DashboardDueWindowsCard'

const PICKERL_DUE_HREF = '/vehicles/pickerl-due'

function PickerlDueTile({ window }: { window: (typeof DUE_CARD_WINDOWS)[number] }) {
  const { t } = useInspectionTranslation('vehicles')
  const { data, isLoading, isError, refetch } = usePickerlDueList({ window, exclude_unknown: 'true', page: 1, pageSize: 1 }, { cardTimeout: true })

  const href = `${PICKERL_DUE_HREF}?filter_window=${window}`
  return (
    <DashboardDueWindowTile
      to={href}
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
  const { t } = useInspectionTranslation('vehicles')
  return (
    <DashboardDueWindowsCard
      title={t('dashboardWidgets.pickerlDueCardTitle')}
      note={<SiteScopeNote href={PICKERL_DUE_HREF} />}
    >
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
