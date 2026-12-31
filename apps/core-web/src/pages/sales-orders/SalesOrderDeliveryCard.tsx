import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDateOnlyLocalized } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'
import type { SalesDelivery } from './sales-order-delivery-return'
import { deliveryPartText, useDeliveryQuantity } from './use-delivery-quantity'
import type { SalesOrderDeliveryReturnStep } from './useSalesOrderDeliveryReturn'

/** What came back before the invoice, also after the order was cancelled by it. */
function DeliveryReturns({ delivery }: { delivery: SalesDelivery }) {
  const { t, i18n } = useTranslation('sales')
  const quantityOf = useDeliveryQuantity()
  const returns = delivery.returns ?? []
  if (returns.length === 0) return null
  const lines = new Map((delivery.lines ?? []).map((line) => [line.id, line]))
  return (
    <div className="space-y-1">
      <h3 className="font-medium">{t('orders.detail.deliveryCard.returns')}</h3>
      <ul aria-label={t('orders.detail.deliveryCard.returns')} className="space-y-1">
        {returns.map((entry) => {
          const line = lines.get(entry.delivery_line_id)
          return (
            <li key={entry.id}>
              <p>
                {t('orders.detail.deliveryCard.returnRow', {
                  date: formatIsoDateOnlyLocalized(entry.return_date, i18n.language),
                  quantity: quantityOf(entry.quantity, line),
                  part: deliveryPartText(line),
                })}
              </p>
              {entry.reason ? <p className="whitespace-pre-wrap text-muted-foreground">{entry.reason}</p> : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** What the monthly invoice still has to bill, and the way to take goods back before it. */
function OpenDelivery({ delivery, deliveryReturn }: { delivery: SalesDelivery; deliveryReturn: SalesOrderDeliveryReturnStep }) {
  const { t } = useTranslation('sales')
  const { action, record, context, access, held } = deliveryReturn
  return (
    <>
      <p>{t('orders.detail.deliveryCard.openNet', { amount: formatCurrency(delivery.open_net) })}</p>
      <p>{t('orders.detail.deliveryCard.openGross', { amount: formatCurrency(delivery.open_gross) })}</p>
      <RegistryActionButton
        action={action}
        record={record}
        runContext={context}
        access={access}
        disabled={held}
        className="h-auto min-h-10 max-w-full whitespace-normal max-sm:min-h-11"
      />
    </>
  )
}

/** The collective invoice that bills this delivery (AUT-4537). */
function DeliveryInvoice({ delivery }: { delivery: SalesDelivery }) {
  const { t } = useTranslation('sales')
  const canRead = can(useAccess(), 'invoice.read')
  const { invoice } = delivery
  if (!invoice) return null
  const text = t('orders.detail.deliveryCard.invoice', { number: invoice.invoice_number ?? '' })
  if (!canRead) return <p>{text}</p>
  return (
    <Button variant="link" className="h-auto max-w-full justify-start whitespace-normal px-0 text-left max-sm:min-h-11" asChild>
      <Link to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', invoice.id)}>{text}</Link>
    </Button>
  )
}

/** AUT-4530: the delivery note of a handed over order; AUT-4534: what came back from it. */
export function SalesOrderDeliveryCard({
  delivery,
  deliveryReturn,
}: {
  delivery: SalesDelivery
  deliveryReturn: SalesOrderDeliveryReturnStep
}) {
  const { t, i18n } = useTranslation('sales')
  return (
    <Card data-testid="sales-order-delivery">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.deliveryCard.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 break-words px-4 pb-3 text-sm">
        <p className="font-medium">{delivery.delivery_number}</p>
        <p>{t('orders.detail.deliveryCard.date', { date: formatIsoDateOnlyLocalized(delivery.delivery_date, i18n.language) })}</p>
        {delivery.picked_up_by ? <p>{t('orders.detail.deliveryCard.pickedUpBy', { name: delivery.picked_up_by })}</p> : null}
        <DeliveryInvoice delivery={delivery} />
        {delivery.return_offered ? <OpenDelivery delivery={delivery} deliveryReturn={deliveryReturn} /> : null}
        <DeliveryReturns delivery={delivery} />
      </CardContent>
    </Card>
  )
}
