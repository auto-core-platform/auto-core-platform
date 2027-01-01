import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { can, type Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useSalesOrderCheckoutPreview, type SalesOrderCheckout } from '@/api/sales-order-checkout'
import type { SalesOrder } from '@/api/types'
import type { CheckoutSummary, IssuedInvoice } from '@/components/checkout/checkout-types'
import { canInvoiceSalesOrder } from '@/features/actions/action-role-predicates'
import { createSalesOrderCheckoutAction } from '@/features/actions/sales-order-row-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { flushOrderEdits } from './sales-order-edit-flush'
import { missingQuantity, useOpenSalesOrderStock } from './sales-order-stock'

const PAYABLE_INVOICE = ['DRAFT', 'FINALIZED', 'ISSUED']

/** Rights to invoice and to take payments; which payment right depends on how the company takes money. */
function mayInvoice(access: Access): boolean {
  return (
    canInvoiceSalesOrder(access) &&
    can(access, 'invoice.issue') &&
    can(access, 'invoice.read') &&
    (can(access, 'cash_register.payment.take') || can(access, 'invoice.settlement.record'))
  )
}

/** The preview as an offer, or null where "Kassieren" is not offered at all. */
function offerOf(preview: SalesOrderCheckout | undefined, access: Access) {
  const way = preview?.paymentWay
  if (!preview || !way || !(Number(preview.amountToPay) > 0)) return null
  if (preview.invoice && !PAYABLE_INVOICE.includes(preview.invoice.status)) return null
  const right = way === 'REGISTER' ? 'cash_register.payment.take' : 'invoice.settlement.record'
  return can(access, right) ? { ...preview, paymentWay: way } : null
}

/** A quote, a cancelled, a delivered or an empty order has nothing to take. */
function hasSale(order: SalesOrder): boolean {
  return order.status !== 'CANCELLED' && order.status !== 'DELIVERED' && !isSalesQuoteStatus(order.status) && order.items.length > 0
}

/** Why an offered "Kassieren" cannot run now. */
function reasonKeyOf(offer: ReturnType<typeof offerOf>, short: boolean) {
  if (!offer) return null
  return short ? 'parts' : offer.blocker
}

type Opened = {
  summary: CheckoutSummary
  draftId: string | null
  issuedInvoice: IssuedInvoice | null
  orderNumberMissing: boolean
}

function openedFrom(offer: NonNullable<ReturnType<typeof offerOf>>): Opened {
  const { invoice } = offer
  const isDraft = invoice?.status === 'DRAFT'
  return {
    summary: offer,
    orderNumberMissing: offer.orderNumberMissing && (!invoice || isDraft),
    draftId: invoice && isDraft ? invoice.id : null,
    issuedInvoice:
      invoice && !isDraft ? { id: invoice.id, number: invoice.number ?? '', outstanding: offer.amountToPay } : null,
  }
}

/** "Kassieren" of a sales order: whether it is offered, why it is disabled, and the open dialog. `saving`: lines are not stored yet. */
export function useSalesOrderCheckout(order: SalesOrder, saving: boolean) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const relevant = hasSale(order)
  const preview = useSalesOrderCheckoutPreview(order, relevant && mayInvoice(access))
  const offer = relevant ? offerOf(preview.data, access) : null
  const short = [...useOpenSalesOrderStock(order).stocks.values()].some((stock) => missingQuantity(stock) > 0)
  // The snapshot the dialog opened with: the order changes while it runs.
  const [opened, setOpened] = useState<Opened | null>(null)

  const reasonKey = reasonKeyOf(offer, short)
  const reason = reasonKey ? t(`orders.detail.checkout.reason.${reasonKey}`) : null

  const open = async () => {
    if (!(await flushOrderEdits(order.id))) return
    // Down payments and edits do not show on the order: ask again before anything is shown.
    const fresh = offerOf((await preview.refetch()).data, access)
    if (fresh && !fresh.blocker) setOpened(openedFrom(fresh))
  }

  const action = useMemo(() => createSalesOrderCheckoutAction(t), [t])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const context = { run: () => void open() }
  const runnable = offer !== null && !reason && !saving
  const definitions = useMemo(() => (runnable ? [action] : []), [action, runnable])
  usePublishCurrentRecordActions('sales_order', record, definitions, context, access, order.order_number)

  return {
    loading: preview.isLoading,
    offered: offer !== null,
    walkIn: order.customer.is_walk_in === true,
    reason,
    action,
    record,
    context,
    access,
    opened,
    close: () => setOpened(null),
  }
}

export type SalesOrderCheckoutStep = ReturnType<typeof useSalesOrderCheckout>
