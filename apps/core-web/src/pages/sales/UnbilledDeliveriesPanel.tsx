import { useTranslation } from 'react-i18next'
import type { UnbilledDeliveries } from '@/api/invoice-backlog'
import { formatIsoMonth } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'

function DeliveriesRow({ row }: { row: UnbilledDeliveries }) {
  const { t } = useTranslation('sales')
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2">
      <div className="min-w-0 break-words">
        <p className="font-medium">{row.customer_name}</p>
        <p className="text-sm text-muted-foreground">
          {[
            row.site_name,
            t('invoices.list.delivered.month', { month: formatIsoMonth(row.month) }),
            t('invoices.list.delivered.deliveries', { count: row.delivery_count }),
            t('invoices.list.delivered.age', { count: row.age_days }),
          ].join(' · ')}
        </p>
        {row.month_finished ? <p className="text-sm font-medium">{t('invoices.list.delivered.monthFinished')}</p> : null}
      </div>
      <div className="text-sm tabular-nums sm:text-right">
        <p>{t('invoices.list.delivered.net', { amount: formatCurrency(row.net) })}</p>
        <p className="font-medium">{t('invoices.list.delivered.gross', { amount: formatCurrency(row.gross) })}</p>
      </div>
    </li>
  )
}

/** "Geliefert, nicht abgerechnet (n)": deliveries that wait for the collective invoice (AUT-4530). */
export function UnbilledDeliveriesPanel({ rows }: { rows: readonly UnbilledDeliveries[] }) {
  const { t } = useTranslation('sales')
  return (
    <section aria-label={t('invoices.list.delivered.regionLabel')} className="rounded-lg border bg-card p-4" data-testid="unbilled-deliveries">
      <ul className="divide-y">
        {rows.map((row) => (
          <DeliveriesRow key={`${row.recipient_customer_id}-${row.site_id}-${row.month}`} row={row} />
        ))}
      </ul>
    </section>
  )
}
