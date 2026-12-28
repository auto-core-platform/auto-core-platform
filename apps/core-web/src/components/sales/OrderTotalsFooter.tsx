import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/utils'
import type { TaxSummary } from '@/pages/sales-orders/sales-order-tax'

/** Footer of a document: net, VAT per rate and bold gross, as on the invoice. */
export function OrderTotalsFooter({
  summary,
  stored = true,
}: {
  summary: TaxSummary
  /** False on the page of a new order, where the customer may still be missing. */
  stored?: boolean
}) {
  const { t } = useTranslation('sales')
  return (
    <dl
      className="p-4 flex flex-col items-end gap-1 border-t bg-muted/50 text-sm md:flex-auto md:flex-row md:flex-wrap md:items-center md:justify-end md:gap-x-6 md:py-2"
      data-testid="order-totals"
    >
      <div className="flex gap-4">
        <dt className="text-muted-foreground">{t('orders.totals.net')}</dt>
        <dd data-testid="order-total-net">{formatCurrency(summary.net)}</dd>
      </div>
      {summary.buckets.map((bucket) => (
        <div key={bucket.rate} className="flex gap-4">
          <dt className="text-muted-foreground">{t('orders.totals.tax', { rate: bucket.rate })}</dt>
          <dd data-testid={`order-total-tax-${bucket.rate}`}>{formatCurrency(bucket.tax)}</dd>
        </div>
      ))}
      <div className="flex items-center gap-4">
        <dt className="font-semibold">{t('orders.totals.gross')}</dt>
        <dd className="text-2xl font-bold" data-testid="order-total-gross">
          {summary.complete ? formatCurrency(summary.gross) : '–'}
        </dd>
      </div>
      {summary.complete ? null : (
        <div className="basis-full text-right text-xs text-muted-foreground">
          <dt className="sr-only">{t('orders.totals.gross')}</dt>
          <dd data-testid="order-total-gross-reason">{t(stored ? 'orders.totals.grossPendingLine' : 'orders.totals.grossPending')}</dd>
        </div>
      )}
    </dl>
  )
}
