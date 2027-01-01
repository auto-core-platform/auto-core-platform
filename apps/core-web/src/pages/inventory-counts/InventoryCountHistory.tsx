import { useTranslation } from 'react-i18next'
import type { InventoryCount } from '@/api/inventory-counts'
import { formatDateTime, formatIsoDateOnly } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'

type Step = 'created' | 'opened' | 'completed' | 'posted' | 'cancelled'

interface HistoryRow {
  step: Step
  at: string
  name: string | null
}

/** Steps that happened, in order: who did each one and when (AUT-2122). */
export function historyRows(count: InventoryCount): HistoryRow[] {
  const rows: Array<[Step, string | null | undefined, string | null | undefined]> = [
    ['created', count.createdAt, count.createdByName],
    ['opened', count.openedAt, count.openedByName],
    ['completed', count.completedAt, count.completedByName],
    ['posted', count.postedAt, count.postedByName],
    ['cancelled', count.cancelledAt, count.cancelledByName],
  ]
  return rows.flatMap(([step, at, name]) => (at ? [{ step, at, name: name ?? null }] : []))
}

/** AUT-4893: the day the differences were booked on, when it is not the day of posting. */
function otherPostingDate({ postedAt, postingDate }: InventoryCount): string | null {
  return postedAt && postingDate && postingDate !== viennaToday(new Date(postedAt)) ? postingDate : null
}

export function InventoryCountHistory({ count }: { count: InventoryCount }) {
  const { t } = useTranslation('inventory')
  const rows = historyRows(count)
  const postingDate = otherPostingDate(count)
  return (
    <section aria-label={t('inventoryCounts.detail.history.title')} data-testid="inventory-count-history">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((row) => (
          <div key={row.step} className="flex flex-wrap gap-x-2" data-testid={`inventory-count-history-${row.step}`}>
            <dt className="font-medium">{t(`inventoryCounts.detail.history.${row.step}`)}</dt>
            <dd className="text-muted-foreground">
              {[
                t('inventoryCounts.detail.history.by', { name: row.name ?? t('ledger.systemUser') }),
                t('inventoryCounts.detail.history.at', { date: formatDateTime(row.at) }),
              ].join(' ')}
              {row.step === 'posted' && postingDate ? ` · ${t('inventoryCounts.detail.history.postingDate', { date: formatIsoDateOnly(postingDate) })}` : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
