import { useTranslation } from 'react-i18next'

import { useTyrePrepareEnabled, useTyrePrepareList } from '@/api/tyre-prepare'
import { DashboardLinkCard } from '@/components/dashboard/DashboardLinkCard'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Skeleton } from '@/components/ui/skeleton'
import { countOpen, countUrgentOpen, neededPrepareItems } from '@/features/tyre-prepare/tyre-prepare-model'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDateOnly } from '@/lib/format'

function TyrePrepareDashboardWidgetContent() {
  const { t } = useTranslation('inventory')
  const { data, isLoading, isError, refetch } = useTyrePrepareList(undefined, true, { cardTimeout: true })
  const items = neededPrepareItems(data?.items ?? [])

  return (
    <DashboardLinkCard
      to={APP_ROUTE_PATHS.tyreStoragePrepare}
      title={`${t('tyreStorage.prepare.widgetTitle')}${data ? ` · ${formatIsoDateOnly(data.targetDate)}` : ''}`}
    >
      <div className="space-y-1">
        {isLoading ? (
          <Skeleton className="h-9 w-24" />
        ) : isError ? (
          <DashboardCardError onRetry={() => void refetch()} />
        ) : data?.state === 'TYRE_PREPARE_TOO_MANY' ? (
          <p className="text-sm">{t('tyreStorage.prepare.tooMany')}</p>
        ) : (
          <>
            <div className="text-3xl font-bold">
              {t('tyreStorage.prepare.openOfTotal', { open: countOpen(items), total: items.length })}
            </div>
            <p className="text-sm text-muted-foreground">
              {t('tyreStorage.prepare.urgentCount', { count: countUrgentOpen(items) })}
            </p>
          </>
        )}
      </div>
    </DashboardLinkCard>
  )
}

/** Dashboard tile "Reifen vorbereiten": open of total for the target day. Shown only while the site setting is on. */
export function TyrePrepareDashboardWidget() {
  const enabled = useTyrePrepareEnabled()
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['inventory'])
  if (!enabled || bundleStatus !== 'ready') return null
  return <TyrePrepareDashboardWidgetContent />
}
