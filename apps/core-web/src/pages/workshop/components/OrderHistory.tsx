import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useWorkshopOrderHistory, type WorkshopOrderHistoryEntry } from '@/api/workshop-order-history'
import { Badge } from '@/components/ui/badge'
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

/** True from the moment the element was on the screen once. */
function useWasSeen() {
  const ref = React.useRef<HTMLElement>(null)
  const [seen, setSeen] = React.useState(false)
  React.useEffect(() => {
    if (seen || !ref.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [seen])
  return [ref, seen] as const
}

/** How much happened and what came last. */
function HistorySummary({ id, entries }: { id: string; entries: WorkshopOrderHistoryEntry[] }) {
  const { t } = useTranslation('workshop')
  const last = entries[0]
  if (!last) return null
  const what = last.kind === 'CREATED' ? t('orderHistory.created') : last.changes[0] ? historyChangeText(t, last.changes[0]) : null
  return (
    <span id={id} className="flex min-w-0 flex-1 items-center gap-2 font-normal text-muted-foreground">
      <Badge variant="secondary" className="tabular-nums">{entries.length}</Badge>
      <span className="truncate">{[what, formatDateTime(last.occurredAt)].filter(Boolean).join(' · ')}</span>
    </span>
  )
}

/** AUT-4037: "Verlauf" at the end of the order, closed until asked for. Its line is read once it is on the screen. */
export function OrderHistory({ orderId, version }: { orderId: string; version: string }) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = React.useState(false)
  const summaryId = React.useId()
  const [ref, seen] = useWasSeen()
  const { data: entries = [] } = useWorkshopOrderHistory(orderId, version, seen)
  const Icon = open ? ChevronUp : ChevronDown

  return (
    <section ref={ref} className="space-y-2 rounded-xl border bg-card px-4 py-1 text-sm" data-testid="order-history">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 w-full justify-between gap-3 px-0 font-semibold"
        aria-label={t('orderHistory.title')}
        aria-describedby={!open && entries.length > 0 ? summaryId : undefined}
        aria-expanded={open}
        data-action-exempt="ui-state"
        onClick={() => setOpen((value) => !value)}
      >
        {t('orderHistory.title')}
        {open ? null : <HistorySummary id={summaryId} entries={entries} />}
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
