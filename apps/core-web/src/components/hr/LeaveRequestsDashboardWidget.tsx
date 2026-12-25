import { useTranslation } from 'react-i18next'
import { SiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useManagerLeaveNotices, usePendingLeave } from '@/api/hr'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { DashboardLinkCard } from '@/components/dashboard/DashboardLinkCard'
import { Skeleton } from '@/components/ui/skeleton'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'

function LeaveRequestsDashboardWidgetContent() {
  const { t } = useTranslation('hr')
  const pending = usePendingLeave(true)
  const notices = useManagerLeaveNotices(true)
  const pendingCount = pending.data?.length ?? 0
  const cancelledCount = notices.data?.length ?? 0

  return (
    <DashboardLinkCard
      to={APP_ROUTE_PATHS.hrLeave}
      title={t('leave.dashboard.title')}
      note={<SiteScopeNote href={APP_ROUTE_PATHS.hrLeave} />}
    >
      {pending.isLoading ? (
        <Skeleton className="h-9 w-12" />
      ) : pending.isError ? (
        <DashboardCardError
          onRetry={() => {
            void pending.refetch()
            void notices.refetch()
          }}
        />
      ) : (
        <div className="space-y-1">
          <div className="text-3xl font-bold" data-testid="leave-requests-dashboard-count">
            {pendingCount}
          </div>
          {cancelledCount > 0 ? (
            <p className="text-sm font-medium text-destructive" data-testid="leave-cancelled-dashboard-notice">
              {t('leave.dashboard.cancelled', { count: cancelledCount })}
            </p>
          ) : null}
        </div>
      )}
    </DashboardLinkCard>
  )
}

/** Dashboard card "Urlaubsanträge" for managers with `hr.leave.decide` (AUT-3086). */
export function LeaveRequestsDashboardWidget() {
  const canDecide = can(useAccess(), 'hr.leave.decide')
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['hr'])
  if (!canDecide || bundleStatus !== 'ready') {
    return null
  }
  return <LeaveRequestsDashboardWidgetContent />
}
