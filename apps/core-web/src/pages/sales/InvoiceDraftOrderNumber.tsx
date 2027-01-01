import { useQueryClient } from '@tanstack/react-query'
import { useAccess } from '@/access/use-access'
import { invoiceKeys } from '@/api/sales'
import type { Customer, Invoice } from '@/api/types'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { useSaveOrderNumber } from '@/pages/sales-orders/customer-order-number'
import { CustomerOrderNumberCard } from '@/pages/sales-orders/CustomerOrderNumberCard'
import { isFreeInvoice } from './free-invoice'
import { useInvoiceDraft } from './invoice-draft-context'

/** AUT-4910: the recipient of this draft asks for an order number and its sales order has none. */
export function isDraftOrderNumberMissing(invoice: Invoice, recipient: Customer | null): boolean {
  return Boolean(invoice.sales_order_id && recipient?.requires_order_number && !invoice.sales_order?.payer_order_number)
}

function OrderNumber({ invoice, orderId }: { invoice: Invoice; orderId: string }) {
  const access = useAccess()
  const queryClient = useQueryClient()
  const save = useSaveOrderNumber(orderId)
  const { readOnly } = useInvoiceDraft()
  return (
    <CustomerOrderNumberCard
      value={invoice.sales_order?.payer_order_number}
      readOnly={readOnly || !canUpdateSalesOrder(access)}
      onSave={async (next) => {
        await save(next)
        // The draft reads the number with its order.
        await queryClient.invalidateQueries({ queryKey: invoiceKeys.detail(invoice.id) })
      }}
    />
  )
}

/** The number of the draft's order. A free invoice has no order page, so it always offers the field. */
export function InvoiceDraftOrderNumber() {
  const { invoice, editor } = useInvoiceDraft()
  const orderId = invoice.sales_order_id
  if (!orderId) return null
  const relevant = isFreeInvoice(invoice) || editor.customer?.requires_order_number || invoice.sales_order?.payer_order_number
  return relevant ? <OrderNumber invoice={invoice} orderId={orderId} /> : null
}
