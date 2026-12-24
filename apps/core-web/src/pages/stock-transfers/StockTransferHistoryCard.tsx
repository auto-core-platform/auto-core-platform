import { useTranslation } from 'react-i18next'
import { useStockTransferHistory } from '@/api/stock-transfers'
import type { StockTransferHistoryEvent } from '@/api/stock-transfers'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime, formatQuantity } from '@/lib/format'
import { CardSkeleton } from '@/components/ui/skeleton-presets'

function stepLabel(t: ReturnType<typeof useTranslation<'inventory'[]>>['t'], kind: string): string {
  switch (kind) {
    case 'APPROVED':
      return t('inventory:stockTransfers.detail.history.steps.APPROVED')
    case 'REJECTED':
      return t('inventory:stockTransfers.detail.history.steps.REJECTED')
    case 'CANCELLED':
      return t('inventory:stockTransfers.detail.history.steps.CANCELLED')
    case 'SHIPPED':
      return t('inventory:stockTransfers.detail.history.steps.SHIPPED')
    case 'RECEIVED':
      return t('inventory:stockTransfers.detail.history.steps.RECEIVED')
    case 'RETURN_ANNOUNCED':
      return t('inventory:stockTransfers.detail.history.steps.RETURN_ANNOUNCED')
    case 'RETURN_BLOCKED':
      return t('inventory:stockTransfers.detail.history.steps.RETURN_BLOCKED')
    case 'RETURNED':
      return t('inventory:stockTransfers.detail.history.steps.RETURNED')
    case 'LOST':
      return t('inventory:stockTransfers.detail.history.steps.LOST')
    default:
      return t('inventory:stockTransfers.detail.history.steps.REQUESTED')
  }
}

function lineLabel(line: StockTransferHistoryEvent['lines'][number]): string {
  return [line.sku, line.name].filter(Boolean).join(' · ')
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
      {event.lines.length > 0 ? (
        <ul className="text-sm text-muted-foreground">
          {event.lines.map((line, index) => (
            <li key={`${lineLabel(line)}-${line.binCode}-${index}`}>
              {t('inventory:stockTransfers.detail.history.lineQty', {
                qty: formatQuantity(line.quantity),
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
