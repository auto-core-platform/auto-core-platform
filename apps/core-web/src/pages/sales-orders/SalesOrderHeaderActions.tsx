import { useMemo } from 'react'
import { useIsMutating } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { ADVANCE_STATUS_MUTATION_KEY } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { canInvoiceSalesOrder } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createSalesOrderAdvanceStatusAction,
  createSalesOrderInvoiceAction,
  createSalesOrderReleasePicksAction,
  createSalesOrderRowActions,
  isSalesOrderInvoiceBlockedByNoItems,
} from '@/features/actions/sales-order-row-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { openInvoiceLabelKey } from './sales-order-invoice-link'
import { menuEntry, SalesOrderMoreMenu } from './SalesOrderMoreMenu'
import { SalesOrderPrintMenu } from './SalesOrderPrintMenu'
import { SalesOrderCheckoutButton } from './SalesOrderCheckoutButton'
import { useSalesOrderCheckout } from './use-sales-order-checkout'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesOrderCancel } from './useSalesOrderCancel'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

const PRIMARY = { variant: 'default', size: 'lg', className: 'gap-2 max-sm:min-h-11' } as const

type InvoiceProps = { order: SalesOrder; onCreateInvoice: (order: SalesOrder) => void; pending: boolean }

/** `secondary`: "Kassieren" is the main step of this order (AUT-4731). */
function InvoiceButton({ order, onCreateInvoice, pending, secondary }: InvoiceProps & { secondary: boolean }) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()
  return (
    <RegistryActionButton
      {...PRIMARY}
      variant={secondary ? 'outline' : PRIMARY.variant}
      action={createSalesOrderInvoiceAction(t)}
      label={order.invoice ? t(openInvoiceLabelKey(order.invoice)) : undefined}
      record={order}
      runContext={{ navigate, onCreateInvoice }}
      access={access}
      disabled={pending}
      aria-busy={pending}
      aria-describedby={isInvoiceRefused(order) ? 'create-invoice-block-hint' : undefined}
    />
  )
}

/** The invoice draft stays possible; issuing it is what the block of the payer refuses (AUT-3361, AUT-3337). */
function isInvoiceRefused({ status, bill_to_customer: payer, customer }: SalesOrder): boolean {
  return status !== 'INVOICED' && isCustomerBlocked((payer ?? customer).block_level)
}

/** Why there is no invoice yet, readable without opening the menu. */
function InvoiceHints({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  return (
    <>
      {isInvoiceRefused(order) ? (
        <p id="create-invoice-block-hint" className="text-xs text-destructive" data-testid="create-invoice-block-hint">
          {t('orders.detail.createInvoiceBlocked')}
        </p>
      ) : null}
      {isSalesOrderInvoiceBlockedByNoItems(order) ? (
        <p className="text-xs text-muted-foreground" data-testid="create-invoice-no-items-hint">
          {t('orders.detail.createInvoiceNoItems')}
        </p>
      ) : null}
    </>
  )
}

/** Everything a member can do with the order besides the next step. */
function useOrderMenu(order: SalesOrder) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()
  const advancing = useIsMutating({ mutationKey: ADVANCE_STATUS_MUTATION_KEY }) > 0
  const onReleasePicks = useSalesOrderReleasePicksHandler()
  const onDelete = useSalesOrderDeleteHandler({ onDeleted: () => navigate(APP_ROUTE_PATHS.salesOrders) })
  const cancel = useSalesOrderCancel(order)
  const advance = useMemo(() => createSalesOrderAdvanceStatusAction(t), [t])
  const remove = createSalesOrderRowActions(t).find((action) => action.id === ENTITY_ACTION_IDS.salesOrderDelete)!
  // Without the right to invoice, moving the order on is the next step.
  const advanceIsNext = !canInvoiceSalesOrder(access)

  return {
    dialog: cancel.dialog,
    nextStep: advanceIsNext ? (
      <RegistryActionButton
        {...PRIMARY}
        action={advance}
        label={advance.labelFor?.(order)}
        loading={advancing}
        record={order}
        runContext={{ onAdvanceStatus }}
        access={access}
      />
    ) : null,
    entries: [
      ...(advanceIsNext ? [] : menuEntry(advance, order, { onAdvanceStatus }, access, { disabled: advancing })),
      ...menuEntry(
        createSalesOrderReleasePicksAction(t),
        order,
        { onReleasePicks: (orderId: string) => onReleasePicks(orderId) },
        access,
      ),
      ...menuEntry(cancel.action, order, cancel.runContext, access, { danger: true }),
      ...menuEntry(remove, order, { navigate, onDelete, t }, access, { danger: true }),
    ],
  }
}

/** Header of an order: print, everything else in "⋯", and the next useful step as the only filled button. */
export function SalesOrderHeaderActions({ order, onCreateInvoice, pending }: InvoiceProps) {
  const { dialog, nextStep, entries } = useOrderMenu(order)
  const checkout = useSalesOrderCheckout(order, pending)
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        <SalesOrderPrintMenu order={order} />
        <SalesOrderMoreMenu entries={entries} />
        <SalesOrderCheckoutButton order={order} checkout={checkout} />
        <InvoiceButton order={order} onCreateInvoice={onCreateInvoice} pending={pending} secondary={checkout.primary} />
        {nextStep}
      </div>
      <InvoiceHints order={order} />
      {dialog}
    </div>
  )
}
