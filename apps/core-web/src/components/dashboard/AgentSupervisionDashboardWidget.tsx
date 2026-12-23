import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAgentSupervisionSummary } from '@/api/agent-supervision-triage'
import { useAuthSession } from '@/api/auth-session'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { DashboardLinkCard } from '@/components/dashboard/DashboardLinkCard'
import { Skeleton } from '@/components/ui/skeleton'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { isAgentSupervisionEnabled } from '@/lib/runtime-flags'

function AgentSupervisionDashboardWidgetContent() {
  const { t } = useTranslation('agent')
  const { data, isError, refetch } = useAgentSupervisionSummary()

  return (
    <DashboardLinkCard to={APP_ROUTE_PATHS.agentSupervision} title={t('header.title')}>
      {isError && !data ? (
        <DashboardCardError onRetry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-9 w-12" />
      ) : (
        <div className="space-y-1" data-testid="agent-supervision-dashboard-summary">
          <p className="text-lg font-semibold">
            {data.count === 0 ? t('summary.none') : t('summary.waiting', { count: data.count })}
          </p>
          {data.expires_today_count > 0 && (
            <p className="text-sm font-medium text-destructive">
              {t('summary.expiresToday', { count: data.expires_today_count })}
            </p>
          )}
        </div>
      )}
    </DashboardLinkCard>
  )
}

/** Dashboard card with the open supervision entries of the active site, for roles that may decide them (AUT-2803). */
export function AgentSupervisionDashboardWidget() {
  const access = useAccess()
  const hasNoSite = useAuthSession().data?.activeSiteId === null
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['agent'])
  if (!isAgentSupervisionEnabled() || !can(access, 'agent.supervision.read') || hasNoSite || bundleStatus !== 'ready') {
    return null
  }
  return <AgentSupervisionDashboardWidgetContent />
}
