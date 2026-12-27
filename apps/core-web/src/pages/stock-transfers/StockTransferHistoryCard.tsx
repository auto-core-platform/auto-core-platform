import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useStockTransferHistory } from '@/api/stock-transfers'
import type { StockTransferHistoryEvent } from '@/api/stock-transfers'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime, formatQuantity } from '@/lib/format'
import { CardSkeleton } from '@/components/ui/skeleton-presets'

const STEP_LABEL_KEYS = {
  REQUESTED: 'inventory:stockTransfers.detail.history.steps.REQUESTED',
  APPROVED: 'inventory:stockTransfers.detail.history.steps.APPROVED',
  REJECTED: 'inventory:stockTransfers.detail.history.steps.REJECTED',
  CANCELLED: 'inventory:stockTransfers.detail.history.steps.CANCELLED',
  SHIPPED: 'inventory:stockTransfers.detail.history.steps.SHIPPED',
  RECEIVED: 'inventory:stockTransfers.detail.history.steps.RECEIVED',
  RETURN_ANNOUNCED: 'inventory:stockTransfers.detail.history.steps.RETURN_ANNOUNCED',
  RETURN_BLOCKED: 'inventory:stockTransfers.detail.history.steps.RETURN_BLOCKED',
  RETURNED: 'inventory:stockTransfers.detail.history.steps.RETURNED',
  LOST: 'inventory:stockTransfers.detail.history.steps.LOST',
  CHANGED: 'inventory:stockTransfers.detail.history.steps.CHANGED',
  REMAINDER_LATER: 'inventory:stockTransfers.detail.history.steps.REMAINDER_LATER',
  REMAINDER_DROPPED: 'inventory:stockTransfers.detail.history.steps.REMAINDER_DROPPED',
  FOLLOW_UP_OF: 'inventory:stockTransfers.detail.history.steps.FOLLOW_UP_OF',
} as const

function stepLabel(t: ReturnType<typeof useTranslation<'inventory'[]>>['t'], kind: string): string {
  return t(STEP_LABEL_KEYS[kind as keyof typeof STEP_LABEL_KEYS] ?? STEP_LABEL_KEYS.REQUESTED)
}

function lineLabel(line: StockTransferHistoryEvent['lines'][number]): string {
  return [line.sku, line.name].filter(Boolean).join(' · ')
}

/** AUT-3553: which header fields an edit changed, and the transfer a partial shipment points to. */
function EventDetails({ event }: { event: StockTransferHistoryEvent }) {
  const { t } = useTranslation(['inventory'])
  return (
    <>
      {event.changedFields?.length ? (
        <p className="text-sm">
          {event.changedFields
            .map((field) => t(`inventory:stockTransfers.detail.history.fields.${field as 'note'}`))
            .join(', ')}
        </p>
      ) : null}
      {event.relatedTransfer ? (
        <Link
          className="inline-flex min-h-11 items-center text-sm font-medium underline"
          to={`/stock-transfers/${event.relatedTransfer.id}`}
        >
          {event.relatedTransfer.number}
        </Link>
      ) : null}
    </>
  )
}

function HistoryEntry({ event }: { event: StockTransferHistoryEvent }) {
  const { t } = useTranslation(['inventory'])
  return (
    <li className="space-y-1 border-l-2 border-border pl-4" data-testid={`transfer-history-${event.kind}`}>
      <p className="font-medium">{stepLabel(t, event.kind)}</p>
      <p className="text-sm text-muted-foreground">
        {t('inventory:stockTransfers.detail.history.by', {
          name: event.actorName ?? t('inventory:stockTransfers.detail.history.actorUnknown'),
        })}
        {' · '}
        {event.occurredAt
          ? formatDateTime(event.occurredAt)
          : t('inventory:stockTransfers.detail.history.timeUnknown')}
      </p>
      {event.kind === 'LOST' && event.reason ? <p className="break-words text-sm">{event.reason}</p> : null}
      <EventDetails event={event} />
      {event.lines.length > 0 ? (
        <ul className="text-sm text-muted-foreground">
          {event.lines.map((line, index) => (
            <li key={`${lineLabel(line)}-${line.binCode}-${index}`}>
              {t('inventory:stockTransfers.detail.history.lineQty', {
                qty: [line.previousQuantity, line.quantity]
                  .filter((qty) => qty !== undefined)
                  .map((qty) => formatQuantity(qty))
                  .join(' → '),
                label: [lineLabel(line), line.binCode].filter(Boolean).join(' · '),
              })}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  )
}

export function StockTransferHistoryCard({ transferId }: { transferId: string }) {
  const { t } = useTranslation(['inventory'])
  const { data: events = [], isLoading, error } = useStockTransferHistory(transferId)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">
          {t('inventory:stockTransfers.detail.history.title')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <CardSkeleton lines={4} />
        ) : error ? (
          <p role="alert" className="text-sm text-destructive">
            {t('inventory:stockTransfers.errors.historyLoadFailed')}
          </p>
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('inventory:stockTransfers.detail.history.empty')}</p>
        ) : (
          <ol className="space-y-4">
            {events.map((event) => (
              <HistoryEntry key={event.id} event={event} />
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
