import { useId } from 'react'
import { CheckoutDialog } from '@/components/checkout/CheckoutDialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import type { SalesOrder } from '@/api/types'
import { useIssueSalesOrderInvoice } from './use-issue-sales-order-invoice'
import type { useSalesOrderCheckout } from './use-sales-order-checkout'

type Checkout = ReturnType<typeof useSalesOrderCheckout>

function SalesOrderCheckoutDialog({ order, checkout }: { order: SalesOrder; checkout: Checkout }) {
  const opened = checkout.opened!
  const issue = useIssueSalesOrderInvoice(order.id, opened.draftId)
  return (
    <CheckoutDialog
      siteId={order.site_id!}
      summary={opened.summary}
      issuedInvoice={opened.issuedInvoice}
      issueInvoice={issue}
      onClose={checkout.close}
    />
  )
}

/** AUT-4731: main action for the walk-in customer, beside "Rechnung erstellen" for everyone else. */
export function SalesOrderCheckoutButton({ order, checkout }: { order: SalesOrder; checkout: Checkout }) {
  const reasonId = useId()
  return (
    <>
      {checkout.offered ? (
        <div className="flex flex-col items-end gap-1 max-sm:items-start">
          <RegistryActionButton
            action={checkout.action}
            record={checkout.record}
            runContext={checkout.context}
            access={checkout.access}
            variant={checkout.primary ? 'default' : 'outline'}
            size="lg"
            className="gap-2 max-sm:min-h-11"
            disabled={Boolean(checkout.reason)}
            aria-describedby={disabledReasonDescribedBy(reasonId, checkout.reason)}
          />
          <DisabledReason id={reasonId} reason={checkout.reason} />
        </div>
      ) : null}
      {/* Stays while the money it took makes the button go. */}
      {checkout.opened ? <SalesOrderCheckoutDialog order={order} checkout={checkout} /> : null}
    </>
  )
}
