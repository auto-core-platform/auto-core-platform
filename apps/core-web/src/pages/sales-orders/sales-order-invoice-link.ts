import type { SalesOrder } from '@/api/types'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

type OrderInvoice = NonNullable<SalesOrder['invoice']>

/** A draft opens in the editor; an issued invoice opens its read-only detail. */
export function salesOrderInvoiceHref(invoice: Pick<OrderInvoice, 'id' | 'status'>): string {
  const path = invoice.status === 'DRAFT' ? APP_ROUTE_PATHS.salesInvoiceEdit : APP_ROUTE_PATHS.salesInvoiceDetail
  return path.replace(':id', invoice.id)
}

export function openInvoiceLabelKey(invoice: OrderInvoice) {
  return invoice.status === 'DRAFT' ? 'orders.detail.openInvoiceDraft' : 'orders.detail.openInvoice'
}
