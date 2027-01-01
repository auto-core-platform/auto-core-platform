import { CheckoutDialog } from '@/components/checkout/CheckoutDialog'
import type { SalesOrder } from '@/api/types'
import { useOrderNumberIssue } from './customer-order-number'
import { useIssueSalesOrderInvoice } from './use-issue-sales-order-invoice'
import type { SalesOrderCheckoutStep } from './use-sales-order-checkout'

type Opened = NonNullable<SalesOrderCheckoutStep['opened']>

function OpenedDialog({ order, opened, onClose }: { order: SalesOrder; opened: Opened; onClose: () => void }) {
  const orderNumber = useOrderNumberIssue(opened.orderNumberMissing)
  const issue = useIssueSalesOrderInvoice(order.id, opened.draftId, orderNumber.override)
  return (
    <CheckoutDialog
      siteId={order.site_id!}
      summary={opened.summary}
      issuedInvoice={opened.issuedInvoice}
      issueInvoice={issue}
      onClose={onClose}
      notice={orderNumber.notice}
      blockedReason={orderNumber.blockedReason}
    />
  )
}

/** The dialog of "Kassieren" (AUT-4731). It belongs to the page: the money it takes makes its button go. */
export function SalesOrderCheckoutDialog({ order, checkout }: { order: SalesOrder; checkout: SalesOrderCheckoutStep }) {
  return checkout.opened ? <OpenedDialog order={order} opened={checkout.opened} onClose={checkout.close} /> : null
}
