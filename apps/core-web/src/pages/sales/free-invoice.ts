import type { Invoice } from '@/api/types'

/** AUT-3333: an invoice without an order. Its carrier sales order is never shown or linked. */
export function isFreeInvoice(invoice: Pick<Invoice, 'sales_order'>): boolean {
  return Boolean(invoice.sales_order?.invoice_only)
}
