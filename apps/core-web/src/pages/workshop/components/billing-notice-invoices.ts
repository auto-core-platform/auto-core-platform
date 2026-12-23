import type { WorkshopOrder } from '@/api/types'

/**
 * The invoices the billing notice lists (AUT-4049): the issued ones, once an invoice is credited, was billed in an
 * earlier round, or closes the order. The invoice list leaves these out, so no document shows twice.
 */
export function billingNoticeInvoices(order: WorkshopOrder) {
  const issued = (order.invoices ?? []).filter((invoice) => invoice.status !== 'DRAFT')
  const needed =
    order.status === 'INVOICED' ||
    Boolean(order.billedLineItemIds?.length) ||
    issued.some((invoice) => (invoice.creditNotes?.length ?? 0) > 0)
  return needed ? issued : []
}
