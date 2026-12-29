import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useWorkshopOrderHistory, type WorkshopOrderHistoryEntry } from '@/api/workshop-order-history'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'
import { historyChangeText } from './order-history-text'

function HistoryEntry({ entry }: { entry: WorkshopOrderHistoryEntry }) {
  const { t } = useTranslation('workshop')
  const actor = entry.actorName ?? t(entry.bySystem ? 'orderHistory.system' : 'orderHistory.unknown')

  return (
    <li className="space-y-0.5">
      <div className="text-xs text-muted-foreground">
        <time dateTime={entry.occurredAt}>{formatDateTime(entry.occurredAt)}</time> · {actor}
      </div>
      {entry.kind === 'CREATED' ? <div>{t('orderHistory.created')}</div> : null}
      {entry.changes.map((change) => (
        <div key={change.field} className="break-words">{historyChangeText(t, change)}</div>
      ))}
    </li>
  )
}

function HistoryList({ orderId, version }: { orderId: string; version: string }) {
  const { t } = useTranslation('workshop')
  const query = useWorkshopOrderHistory(orderId, version, true)

  if (query.isPending) {
    return <p role="status" className="text-muted-foreground">{t('orderHistory.loading')}</p>
  }
  if (query.isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-destructive">{t('orderHistory.loadFailed')}</p>
        <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={() => void query.refetch()}>
          {t('orderHistory.retry')}
        </Button>
      </div>
    )
  }
  if (query.data.length === 0) {
    return <p className="text-muted-foreground">{t('orderHistory.empty')}</p>
  }
  return (
    <ol className="space-y-3">
      {query.data.map((entry) => <HistoryEntry key={entry.id} entry={entry} />)}
    </ol>
  )
}

/** AUT-4037: "Verlauf" at the end of the order, closed until asked for. */
export function OrderHistory({ orderId, version }: { orderId: string; version: string }) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = React.useState(false)
  const Icon = open ? ChevronUp : ChevronDown

  return (
    <section className="space-y-2 rounded-xl border bg-card px-4 py-1 text-sm" data-testid="order-history">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 w-full justify-between px-0 font-semibold"
        aria-expanded={open}
        data-action-exempt="ui-state"
        onClick={() => setOpen((value) => !value)}
      >
        {t('orderHistory.title')}
        <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
      </Button>
      {open ? (
        <div className="pb-3">
          <HistoryList orderId={orderId} version={version} />
        </div>
      ) : null}
    </section>
  )
}
