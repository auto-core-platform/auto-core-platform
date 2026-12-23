import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { translateApiError } from '@/api/api-error'
import { useSetActiveSite } from '@/api/sites'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createWorkOrderSwitchSiteAction } from '@/features/actions/work-order-switch-site-action'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'
import { orderLoadFailure } from './order-load-failure'

export function OrderLoading() {
  const { t } = useTranslation('workshop')
  return <DetailSkeleton label={t('orderDetail.loading')} />
}

function OrderStateCard({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  const { t } = useTranslation('workshop')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground mb-4">{description}</p>
        <div className="flex flex-wrap gap-2 max-sm:flex-col">
          {action}
          <Button asChild variant={action ? 'outline' : 'default'} className="max-sm:min-h-11">
            <Link to="/workshop/orders">{t('orderDetail.backToOrders')}</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/** One click to the order's site; the page stays on the order and loads it there. Also offered in Strg+K. */
function OrderAtOtherSite({ orderId, siteId, siteName, error }: { orderId: string; siteId: string; siteName: string; error: unknown }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const setActiveSite = useSetActiveSite()
  const mutate = setActiveSite.mutate
  const action = useMemo(() => createWorkOrderSwitchSiteAction(t, siteName), [t, siteName])
  const actions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: orderId, siteId, siteName }), [orderId, siteId, siteName])
  const runContext = useMemo(
    () => ({
      switchSite: (id: string) =>
        mutate(id, { onError: (failure: unknown) => toast.error(shellSwitchSiteFailedMessage(failure)) }),
    }),
    [mutate],
  )
  usePublishCurrentRecordActions('workshop_order', record, actions, runContext, access, siteName)

  return (
    <OrderStateCard
      title={t('orderDetail.otherSiteTitle', { site: siteName })}
      description={translateApiError(error)}
      action={
        <RegistryActionButton
          action={action}
          record={record}
          runContext={runContext}
          access={access}
          variant="default"
          loading={setActiveSite.isPending}
          className="max-sm:min-h-11"
        />
      }
    />
  )
}

/** Shown when the order page has no order: not loaded, at another site, or not found. */
export function OrderUnavailable({ orderId, error, onRetry }: { orderId: string; error: unknown; onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  const failure = orderLoadFailure(error)

  if (failure.kind === 'otherSite') {
    return <OrderAtOtherSite orderId={orderId} siteId={failure.siteId} siteName={failure.siteName} error={error} />
  }
  if (failure.kind === 'notFound') {
    return <OrderStateCard title={t('orderDetail.notFoundTitle')} description={t('orderDetail.notFoundDescription')} />
  }
  return (
    <OrderStateCard
      title={t('orderDetail.loadFailedTitle')}
      description={t('orderDetail.loadFailedDescription')}
      action={
        <Button type="button" data-action-exempt="ui-state" className="max-sm:min-h-11" onClick={onRetry}>
          {t('orderDetail.reload')}
        </Button>
      }
    />
  )
}
