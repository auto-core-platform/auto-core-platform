import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  WEBHOOK_DELIVERY_PAGE_SIZE,
  type WebhookDelivery,
  type WebhookDeliveryStatus,
  useReplayWebhookDeliveries,
  useWebhookDeliveries,
} from '@/api/webhook-endpoints'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { deliveryErrorText, deliveryMetaText } from './webhook-delivery-text'

const BUTTON_CLASS = 'max-sm:min-h-11'
const PANEL_LIMIT = 50
const FILTERS: (WebhookDeliveryStatus | null)[] = [null, 'PENDING', 'DEAD', 'DELIVERED']

function countLabel(list: { data: unknown[]; nextCursor: string | null } | undefined): string {
  if (!list) return '…'
  return list.nextCursor ? `${list.data.length}+` : String(list.data.length)
}

/** Row summary: last successful delivery, open and failed deliveries. */
export function WebhookDeliverySummary({ endpointId }: { endpointId: string }) {
  const { t } = useTranslation('settings')
  const delivered = useWebhookDeliveries(endpointId, 'DELIVERED', 1)
  const dead = useWebhookDeliveries(endpointId, 'DEAD', WEBHOOK_DELIVERY_PAGE_SIZE)
  const pending = useWebhookDeliveries(endpointId, 'PENDING', WEBHOOK_DELIVERY_PAGE_SIZE)

  if (delivered.error || dead.error || pending.error) {
    return (
      <p data-testid='webhook-delivery-summary-error' className='text-xs text-destructive'>
        {t('webhooks.deliveries.loadFailed')}
      </p>
    )
  }
  const last = delivered.data?.data[0]?.deliveredAt
  const failed = dead.data?.data.length ?? 0

  return (
    <div data-testid='webhook-delivery-summary' className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground'>
      <span data-testid='webhook-last-delivery'>
        {delivered.data
          ? last
            ? t('webhooks.deliveries.lastDelivered', { time: formatDateTime(last) })
            : t('webhooks.deliveries.noneDelivered')
          : '…'}
      </span>
      <span data-testid='webhook-pending-count'>{t('webhooks.deliveries.openCount', { count: countLabel(pending.data) })}</span>
      <span data-testid='webhook-failed-count' className={failed > 0 ? 'font-medium text-destructive' : undefined}>
        {t('webhooks.deliveries.failedCount', { count: countLabel(dead.data) })}
      </span>
    </div>
  )
}

function DeliveryItem(props: { delivery: WebhookDelivery; canReplay: boolean; pending: boolean; onReplay: () => void }) {
  const { t } = useTranslation('settings')
  const { delivery } = props
  const errorText = deliveryErrorText(delivery, t)

  return (
    <li data-testid='webhook-delivery' className='space-y-1 rounded-md border p-3 text-sm'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='min-w-0 break-all font-mono text-xs'>{delivery.eventType}</span>
        <Badge data-testid='webhook-delivery-status' variant={delivery.status === 'DEAD' ? 'destructive' : 'outline'}>
          {t(`webhooks.deliveries.status.${delivery.status}`)}
        </Badge>
      </div>
      <p className='text-xs text-muted-foreground'>{deliveryMetaText(delivery, t)}</p>
      {errorText ? <p data-testid='webhook-delivery-error' className='text-xs text-destructive'>{errorText}</p> : null}
      {props.canReplay && delivery.status === 'DEAD' ? (
        <Button variant='outline' size='sm' className={BUTTON_CLASS} disabled={props.pending} onClick={props.onReplay}>
          {t('webhooks.deliveries.replayFrom')}
        </Button>
      ) : null}
    </li>
  )
}

function useReplayAction(endpointId: string) {
  const { t } = useTranslation('settings')
  const replay = useReplayWebhookDeliveries()
  const run = async (fromSequence: string | null) => {
    try {
      const result = await replay.mutateAsync({ id: endpointId, fromSequence })
      toast.success(t('webhooks.deliveries.replayed', { count: result.requeued + result.created }))
    } catch (error) {
      toast.error(getErrorMessage(error, t('webhooks.deliveries.replayFailed')))
    }
  }
  return { run, pending: replay.isPending }
}

/** Collapsible delivery list with status filter and "send again" for failed deliveries. */
export function WebhookDeliveriesPanel({ endpointId, canReplay }: { endpointId: string; canReplay: boolean }) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)
  const [filter, setFilter] = React.useState<WebhookDeliveryStatus | null>(null)
  const query = useWebhookDeliveries(endpointId, filter, PANEL_LIMIT, open)
  const replay = useReplayAction(endpointId)
  const deliveries = query.data?.data ?? []

  return (
    <Collapsible open={open} onOpenChange={setOpen} className='space-y-2'>
      <CollapsibleTrigger asChild>
        <Button variant='outline' size='sm' className={BUTTON_CLASS} aria-expanded={open}>
          {t('webhooks.deliveries.toggle')}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className='space-y-3' data-testid='webhook-deliveries'>
        <div role='group' aria-label={t('webhooks.deliveries.filterLabel')} className='flex flex-wrap gap-2'>
          {FILTERS.map((status) => (
            <Button
              key={status ?? 'all'}
              size='sm'
              variant={filter === status ? 'default' : 'outline'}
              className={BUTTON_CLASS}
              aria-pressed={filter === status}
              onClick={() => setFilter(status)}
            >
              {t(`webhooks.deliveries.filter.${status ?? 'all'}`)}
            </Button>
          ))}
          {canReplay ? (
            <Button size='sm' className={BUTTON_CLASS} disabled={replay.pending} onClick={() => void replay.run(null)}>
              {t('webhooks.deliveries.replayAll')}
            </Button>
          ) : null}
        </div>
        {query.error ? (
          <div className='flex items-center justify-between gap-2 text-sm text-destructive'>
            <span>{getErrorMessage(query.error, t('webhooks.deliveries.loadFailed'))}</span>
            <Button variant='outline' size='sm' className={BUTTON_CLASS} onClick={() => void query.refetch()}>
              {t('webhooks.retry')}
            </Button>
          </div>
        ) : null}
        {!query.isLoading && !query.error && deliveries.length === 0 ? (
          <p data-testid='webhook-deliveries-empty' className='text-sm text-muted-foreground'>{t('webhooks.deliveries.empty')}</p>
        ) : null}
        <ul className='space-y-2'>
          {deliveries.map((delivery) => (
            <DeliveryItem
              key={delivery.id}
              delivery={delivery}
              canReplay={canReplay}
              pending={replay.pending}
              onReplay={() => void replay.run(delivery.sequence)}
            />
          ))}
        </ul>
        {query.data?.nextCursor ? <p className='text-xs text-muted-foreground'>{t('webhooks.deliveries.moreHint', { count: PANEL_LIMIT })}</p> : null}
      </CollapsibleContent>
    </Collapsible>
  )
}
