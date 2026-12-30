import { useTranslation } from 'react-i18next'
import { useInvoiceDeliveries, type InvoiceDelivery } from '@/api/invoice-deliveries'
import type { Invoice } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { PageCard } from '@/components/page/PageCard'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'

function deliveryKind(delivery: InvoiceDelivery) {
  if (delivery.channel === 'HANDED_OVER') return 'invoices.delivery.history.handedOver'
  if (delivery.state === 'SENT') return 'invoices.delivery.history.sent'
  return delivery.state === 'SENDING' ? 'invoices.delivery.history.sending' : 'invoices.delivery.history.unconfirmed'
}

function DeliveryRow({ delivery }: { delivery: InvoiceDelivery }) {
  const { t } = useTranslation('sales')
  const parts = [
    t(deliveryKind(delivery), { date: formatDateTime(delivery.createdAt) }),
    delivery.recipientEmail ? t('invoices.delivery.history.to', { email: delivery.recipientEmail }) : null,
    delivery.createdByName ? t('invoices.delivery.history.by', { name: delivery.createdByName }) : null,
  ]
  return <li className="break-words">{parts.filter(Boolean).join(' ')}</li>
}

function DeliveryHistory({ invoiceId }: { invoiceId: string }) {
  const { t } = useTranslation('sales')
  const { data, isError, refetch } = useInvoiceDeliveries(invoiceId)
  if (data) {
    return data.deliveries.length ? (
      <ul className="space-y-1 text-sm">
        {data.deliveries.map((delivery) => (
          <DeliveryRow key={delivery.id} delivery={delivery} />
        ))}
      </ul>
    ) : (
      <p className="text-sm text-muted-foreground">{t('invoices.delivery.history.empty')}</p>
    )
  }
  if (!isError) return <p className="text-sm text-muted-foreground">{t('invoices.delivery.history.loading')}</p>
  return (
    <div className="flex flex-wrap items-center gap-2" role="alert">
      <p className="text-sm text-destructive">{t('invoices.delivery.history.loadFailed')}</p>
      <Button type="button" variant="outline" size="sm" className={SIDE_ACTION} data-action-exempt="ui-state" onClick={() => void refetch()}>
        {t('invoices.delivery.history.retry')}
      </Button>
    </div>
  )
}

/** AUT-3332: when, where to and by whom an issued invoice reached the customer. */
export function InvoiceDeliveryCard({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  if (invoice.status === 'DRAFT' || !can(access, 'invoice.read')) return null
  return (
    <PageCard title={t('invoices.delivery.history.title')} testId="invoice-delivery-history">
      <DeliveryHistory invoiceId={invoice.id} />
    </PageCard>
  )
}
