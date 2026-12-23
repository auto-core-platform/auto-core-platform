import { useTranslation } from 'react-i18next'

import type { useCustomerReceivablesSummary } from '@/api/receivables'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/utils'
import type { ActiveOrderRow } from '../customer-detail-model'

function OpenInvoices({ summary }: { summary: ReturnType<typeof useCustomerReceivablesSummary> }) {
  const { t } = useTranslation('customers')
  if (summary.data) {
    return (
      <p>
        {summary.data.invoiceCount === 0
          ? t('gdpr.dialog.noInvoices')
          : t('gdpr.dialog.invoices', {
              count: summary.data.invoiceCount,
              amount: formatCurrency(Number(summary.data.totalOutstanding)),
            })}
      </p>
    )
  }
  if (!summary.isError) return <p>{t('gdpr.dialog.loadingInvoices')}</p>
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <p role='alert' className='text-destructive'>{t('gdpr.dialog.invoicesFailed')}</p>
      <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => void summary.refetch()}>
        {t('gdpr.dialog.retry')}
      </Button>
    </div>
  )
}

/** What is still open for the customer, shown before the erasure. */
export function EraseOpenItems({
  summary,
  orders,
}: {
  summary: ReturnType<typeof useCustomerReceivablesSummary>
  orders: ActiveOrderRow[]
}) {
  const { t } = useTranslation('customers')
  return (
    <div className='space-y-1 text-sm' data-testid='erase-open-items'>
      <OpenInvoices summary={summary} />
      <p>{orders.length === 0 ? t('gdpr.dialog.noOrders') : t('gdpr.dialog.orders', { count: orders.length })}</p>
      {orders.length > 0 ? (
        <ul className='max-h-32 overflow-y-auto pl-4 text-muted-foreground'>
          {orders.map((order) => (
            <li key={`${order.type}-${order.id}`} className='list-disc'>{order.number}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
