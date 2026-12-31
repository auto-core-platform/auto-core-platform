import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { CollectiveInvoiceRun, CollectiveRunItem } from './use-collective-invoice-run'

function RunResult({ item }: { item: CollectiveRunItem }) {
  const { t } = useTranslation('sales')
  if (item.state === 'issued') {
    return (
      <Link
        to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', item.invoice.id)}
        className="font-medium text-primary hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center"
      >
        {item.invoice.invoice_number}
      </Link>
    )
  }
  if (item.state === 'waiting') return <p className="text-muted-foreground">{t('invoices.collective.overview.notSent')}</p>
  return <p className="text-destructive">{item.state === 'failed' ? item.error : t('invoices.collective.unclear')}</p>
}

function RunRow({ item }: { item: CollectiveRunItem }) {
  const { t } = useTranslation('sales')
  const { recipient, site, part_number: index, part_count: count } = item.row
  const names = [recipient.name, site.name, count > 1 ? t('invoices.collective.part', { index, count }) : null]
  return (
    <li className="space-y-1 break-words py-2">
      <p>{names.filter(Boolean).join(' · ')}</p>
      <RunResult item={item} />
    </li>
  )
}

/** "2 von 3 bearbeitet", and at the end how many invoices were issued. */
function useStatusText({ items, busy }: Pick<CollectiveInvoiceRun, 'items' | 'busy'>) {
  const { t } = useTranslation('sales')
  const countOf = (state: CollectiveRunItem['state']) => items.filter((item) => item.state === state).length
  const waiting = countOf('waiting')
  const unclear = countOf('unclear')
  const summary = [
    t('invoices.collective.overview.summary', { issued: countOf('issued'), failed: countOf('failed'), waiting }),
    ...(unclear > 0 ? [t('invoices.collective.overview.withoutAnswer', { count: unclear })] : []),
  ].join(', ')
  return {
    text: busy ? t('invoices.collective.overview.progress', { done: items.length - waiting, total: items.length }) : summary,
    resendsRest: !busy && waiting > 0 && unclear > 0,
  }
}

/** What became of every confirmed row; it stays while the list above is loaded again. */
export function CollectiveInvoiceRunPanel({ items, busy }: Pick<CollectiveInvoiceRun, 'items' | 'busy'>) {
  const { t } = useTranslation('sales')
  const { text, resendsRest } = useStatusText({ items, busy })
  if (items.length === 0) return null
  return (
    <div className="space-y-2 rounded-lg border bg-card p-4 text-sm" data-testid="collective-invoice-run">
      <p role="status" className="font-medium">{text}</p>
      {resendsRest ? <p>{t('invoices.collective.overview.resendRest')}</p> : null}
      <ul className="divide-y">
        {items.map((item) => (
          <RunRow key={item.request.idempotencyKey} item={item} />
        ))}
      </ul>
    </div>
  )
}
