import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useWorkshopOrderIntakeChanges, type WorkshopOrderIntakeChange } from '@/api/workshop-intake-changes'
import { Button } from '@/components/ui/button'
import { HISTORY_LABEL_KEY, intakeValueText } from '@/features/workshop/intake-values'
import { formatDateTime } from '@/lib/format'

function HistoryEntry({ entry }: { entry: WorkshopOrderIntakeChange }) {
  const { t } = useTranslation('workshop')
  const notSet = t('orderHeader.notSet')

  return (
    <li className="space-y-0.5">
      <div className="text-xs text-muted-foreground">
        {entry.actorName ?? t('orderHeader.intakeValues.history.unknown')} ·{' '}
        <time dateTime={entry.occurredAt}>{formatDateTime(entry.occurredAt)}</time>
      </div>
      {entry.changes.map((change) => (
        <div key={change.field} className="break-words">
          {t(HISTORY_LABEL_KEY[change.field])}: {intakeValueText(change.field, change.before) ?? notSet}
          {' → '}
          {intakeValueText(change.field, change.after) ?? notSet}
        </div>
      ))}
    </li>
  )
}

function HistoryList({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const query = useWorkshopOrderIntakeChanges(orderId, true)

  if (query.isPending) {
    return <p role="status" className="text-muted-foreground">{t('orderHeader.intakeValues.history.loading')}</p>
  }
  if (query.isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-destructive">{t('orderHeader.intakeValues.history.loadFailed')}</p>
        <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={() => void query.refetch()}>
          {t('orderHeader.intakeValues.history.retry')}
        </Button>
      </div>
    )
  }
  if (query.data.length === 0) {
    return <p className="text-muted-foreground">{t('orderHeader.intakeValues.history.empty')}</p>
  }
  return (
    <ol className="space-y-2">
      {query.data.map((entry) => <HistoryEntry key={entry.id} entry={entry} />)}
    </ol>
  )
}

/** Who changed the intake values, customer or vehicle, from what to what. */
export function OrderIntakeHistory({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = React.useState(false)
  const Icon = open ? ChevronUp : ChevronDown

  return (
    <div className="space-y-2" data-testid="order-intake-history">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 px-0"
        aria-expanded={open}
        data-action-exempt="ui-state"
        onClick={() => setOpen((value) => !value)}
      >
        {t('orderHeader.intakeValues.history.title')}
        <Icon className="ml-1 size-4" />
      </Button>
      {open ? <HistoryList orderId={orderId} /> : null}
    </div>
  )
}
