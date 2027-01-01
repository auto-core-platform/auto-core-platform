import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { CollectivePreviewDelivery as Delivery, CollectivePreviewLine } from '@/api/collective-invoice'
import { RecordTable, type RecordColumn } from '@/components/page/RecordTable'
import { EmptyValue } from '@/components/ui/empty-value'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatPercent } from '@/lib/format'
import { formatIsoDateOnlyLocalized, formatTaxRatePercent } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'
import { deliveryPartText, useDeliveryQuantity } from '@/pages/sales-orders/use-delivery-quantity'

function discountText({ line_discount_type: type, line_discount_value: value }: CollectivePreviewLine): string | null {
  if (!type || !Number(value)) return null
  return type === 'PERCENTAGE' ? formatPercent(Number(value), { maximumFractionDigits: 2 }) : `−${formatCurrency(value)}`
}

function useLineColumns(lines: readonly CollectivePreviewLine[]): RecordColumn<CollectivePreviewLine>[] {
  const { t, i18n } = useTranslation('sales')
  const quantityOf = useDeliveryQuantity()
  const discount: RecordColumn<CollectivePreviewLine> = {
    id: 'discount', header: t('invoices.detail.columns.discount'), kind: 'number', cell: (line) => discountText(line) ?? <EmptyValue />,
  }
  return [
    { id: 'description', header: t('invoices.detail.columns.description'), phone: 'title', cell: deliveryPartText },
    // Without a unit the quantity stands alone.
    { id: 'qty', header: t('invoices.detail.columns.qty'), kind: 'number', cell: ({ quantity, unit }) => quantityOf(quantity, { unit, books_stock: false }) },
    { id: 'price', header: t('invoices.detail.columns.unitPrice'), kind: 'number', cell: (line) => formatCurrency(line.unit_price) },
    ...(lines.some((line) => discountText(line) !== null) ? [discount] : []),
    { id: 'tax', header: t('invoices.detail.columns.tax'), kind: 'number', cell: (line) => formatTaxRatePercent(line.tax_rate, i18n.language) },
    { id: 'total', header: t('invoices.detail.columns.total'), kind: 'number', phone: 'amount', cell: (line) => formatCurrency(line.net_amount) },
  ]
}

function OrderNumber({ delivery }: { delivery: Delivery }) {
  const canRead = can(useAccess(), 'sales.order.read')
  if (!canRead) return delivery.order_number
  return (
    <Link to={APP_ROUTE_PATHS.salesOrderDetail.replace(':id', delivery.sales_order_id)} className="text-primary hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center">
      {delivery.order_number}
    </Link>
  )
}

/** One delivery note: number, day and net amount; order, people and lines open on demand. */
export function CollectiveInvoiceDelivery({ delivery }: { delivery: Delivery }) {
  const { t, i18n } = useTranslation('sales')
  const columns = useLineColumns(delivery.lines)
  return (
    <li>
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 py-1 text-sm">
          <ChevronDown className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
          <span className="font-medium">{delivery.delivery_number}</span>
          <span className="text-muted-foreground">{formatIsoDateOnlyLocalized(delivery.delivery_date, i18n.language)}</span>
          {delivery.customer_order_number ? (
            <span className="min-w-0 break-all">{t('orders.customerNumber.short', { number: delivery.customer_order_number })}</span>
          ) : null}
          <span className="ml-auto tabular-nums">{t('invoices.list.delivered.net', { amount: formatCurrency(delivery.net) })}</span>
        </summary>
        <div className="space-y-2 break-words pb-3 text-sm">
          <p className="flex flex-wrap items-center gap-x-1">
            <span className="text-muted-foreground">{t('invoices.detail.order')}</span>
            <OrderNumber delivery={delivery} />
          </p>
          {delivery.ordering_customer_name ? <p>{t('invoices.collective.orderedBy', { name: delivery.ordering_customer_name })}</p> : null}
          {delivery.picked_up_by ? <p>{t('orders.detail.deliveryCard.pickedUpBy', { name: delivery.picked_up_by })}</p> : null}
          <RecordTable label={t('invoices.detail.lineItems')} columns={columns} groups={[{ id: delivery.id, rows: delivery.lines }]} rowId={(line) => line.id} empty={t('invoices.detail.noLineItems')} />
        </div>
      </details>
    </li>
  )
}
