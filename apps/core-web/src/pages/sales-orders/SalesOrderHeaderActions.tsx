import { useMemo } from 'react'
import { useIsMutating } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { ADVANCE_STATUS_MUTATION_KEY } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  createSalesOrderAdvanceStatusAction,
  createSalesOrderInvoiceAction,
  createSalesOrderPartialInvoiceAction,
  createSalesOrderReleasePicksAction,
  createSalesOrderRowActions,
} from '@/features/actions/sales-order-row-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useStatusLabel } from '@/lib/i18n/enum-labels'
import type { SalesOrderMainAction } from './sales-order-main-action'
import { salesOrderDisplayStatus } from './sales-quote'
import { menuEntry, SalesOrderMoreMenu } from './SalesOrderMoreMenu'
import { SalesOrderPrintMenu } from './SalesOrderPrintMenu'
import type { SalesOrderCheckoutStep } from './use-sales-order-checkout'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesOrderCancel } from './useSalesOrderCancel'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

/** The status badge opens the steps that change it: the next status and cancelling. A plain badge where there are none. */
export function SalesOrderStatusMenu({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()
  const advancing = useIsMutating({ mutationKey: ADVANCE_STATUS_MUTATION_KEY }) > 0
  const cancel = useSalesOrderCancel(order)
  const displayStatus = salesOrderDisplayStatus(order)
  const status = useStatusLabel(displayStatus)
  const badge = <StatusBadge status={displayStatus} />
  const entries = [
    ...menuEntry(createSalesOrderAdvanceStatusAction(t), order, { onAdvanceStatus }, access, { disabled: advancing }),
    ...menuEntry(cancel.action, order, cancel.runContext, access, { danger: true }),
  ]
  return (
    <>
      {entries.length === 0 ? (
        badge
      ) : (
        <SalesOrderMoreMenu
          entries={entries}
          label={t('orders.detail.changeStatus', { status })}
          align="start"
          triggerClassName="h-auto min-h-8 w-auto gap-1 px-1 pointer-coarse:min-h-11"
          trigger={
            <>
              {badge}
              <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </>
          }
        />
      )}
      {cancel.dialog}
    </>
  )
}

type Props = {
  order: SalesOrder
  /** What the bar at the end of the page offers already. */
  next: SalesOrderMainAction
  checkout: SalesOrderCheckoutStep
  onCreateInvoice: (order: SalesOrder) => void
  onCreatePartialInvoice: (order: SalesOrder) => void
  pending: boolean
}

/** Header of an order: print, and in "⋯" everything that is neither the main action of the page nor a status. */
export function SalesOrderHeaderActions({ order, next, checkout, onCreateInvoice, onCreatePartialInvoice, pending }: Props) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()
  const onReleasePicks = useSalesOrderReleasePicksHandler()
  const onDelete = useSalesOrderDeleteHandler({ onDeleted: () => navigate(APP_ROUTE_PATHS.salesOrders) })
  const remove = useMemo(
    () => createSalesOrderRowActions(t).find((action) => action.id === ENTITY_ACTION_IDS.salesOrderDelete)!,
    [t],
  )
  const invoiceIsMain = next.main === 'createInvoice' || next.main === 'openInvoiceDraft'
  return (
    <>
      <SalesOrderPrintMenu order={order} />
      <SalesOrderMoreMenu
        entries={[
          ...(invoiceIsMain ? [] : menuEntry(createSalesOrderInvoiceAction(t), order, { navigate, onCreateInvoice }, access, { disabled: pending })),
          // The bar has no room for the second button on a phone.
          ...(next.beside === 'partialInvoice'
            ? menuEntry(createSalesOrderPartialInvoiceAction(t), order, { navigate, onCreatePartialInvoice }, access, { disabled: pending })
            : []),
          ...(next.beside === 'checkout'
            ? menuEntry(checkout.action, checkout.record, checkout.context, access, { disabled: pending || checkout.reason !== null })
            : []),
          ...menuEntry(
            createSalesOrderReleasePicksAction(t),
            order,
            { onReleasePicks: (orderId: string) => onReleasePicks(orderId) },
            access,
          ),
          ...menuEntry(remove, order, { navigate, onDelete, t }, access, { danger: true }),
        ]}
      />
    </>
  )
}
