import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useTyrePrepareEnabled, useTyrePrepareList } from '@/api/tyre-prepare'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Skeleton } from '@/components/ui/skeleton'
import { countOpen, countUrgentOpen } from '@/features/tyre-prepare/tyre-prepare-model'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDateOnly } from '@/lib/format'

function TyrePrepareDashboardWidgetContent() {
  const { t } = useTranslation('inventory')
  const navigate = useNavigate()
  const { data, isLoading, isError, refetch } = useTyrePrepareList(undefined, true, { cardTimeout: true })
  const items = data?.items ?? []

  return (
    <Card
      role="link"
      tabIndex={0}
      className="min-h-11 cursor-pointer transition-colors hover:bg-muted/50"
      onClick={() => navigate(APP_ROUTE_PATHS.tyreStoragePrepare)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') navigate(APP_ROUTE_PATHS.tyreStoragePrepare)
      }}
    >
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {t('tyreStorage.prepare.widgetTitle')}
          {data ? ` · ${formatIsoDateOnly(data.targetDate)}` : ''}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1">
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
      </CardContent>
    </Card>
  )
}

/** Dashboard tile "Reifen vorbereiten": open of total for the target day. Shown only while the site setting is on. */
export function TyrePrepareDashboardWidget() {
  const enabled = useTyrePrepareEnabled()
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['inventory'])
  if (!enabled || bundleStatus !== 'ready') return null
  return <TyrePrepareDashboardWidgetContent />
}
