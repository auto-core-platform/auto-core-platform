import { useNavigate } from 'react-router-dom'
import type { TFunction } from 'i18next'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'
import { handOffInvoiceDraft } from '@/pages/sales/useInvoicePendingCreate'
import type { SalesOrder } from '@/api/types'
import { flushOrderEdits } from './sales-order-edit-flush'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesOrderPickHandler } from './use-sales-order-pick-handler'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

/** Run context of the sales order record actions in Cmd+K. */
export function useSalesOrderPaletteRunContext(t: TFunction<'sales'>) {
  const navigate = useNavigate()
  const onDelete = useSalesOrderDeleteHandler({ onDeleted: () => navigate(APP_ROUTE_PATHS.salesOrders) })
  const onReleasePicks = useSalesOrderReleasePicksHandler()
  const onPick = useSalesOrderPickHandler()
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()
  // Pending line edits of the open detail editor reach the server before the invoice is built.
  const onCreateInvoice = async (order: SalesOrder) => {
    if (!(await flushOrderEdits(order.id))) return
    handOffInvoiceDraft(order, navigate)
  }
  const onCreatePartialInvoice = async (order: SalesOrder) => {
    if (!(await flushOrderEdits(order.id))) return
    handOffInvoiceDraft(order, navigate, true)
  }
  return { navigate, onDelete, onPick, onReleasePicks, onAdvanceStatus, onCreateInvoice, onCreatePartialInvoice, t }
}
