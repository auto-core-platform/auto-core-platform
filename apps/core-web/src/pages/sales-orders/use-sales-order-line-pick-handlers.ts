import type { SalesOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { canUpdateSalesOrder, isSalesOrderIssued } from '@/features/actions/action-role-predicates'
import { useSalesOrderPickHandler } from './use-sales-order-pick-handler'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

/** Line actions of the order: picking and reset stay open with an invoice draft, until it is issued. */
export function useSalesOrderLinePickHandlers(order: SalesOrder) {
  const access = useAccess()
  const releasePicks = useSalesOrderReleasePicksHandler()
  const pickLine = useSalesOrderPickHandler()
  const canRelease = order.status !== 'INVOICED' && order.status !== 'CANCELLED' && canUpdateSalesOrder(access)
  return {
    onReleaseLine: canRelease ? (itemId: string) => releasePicks(order.id, itemId) : undefined,
    onPickLine: canRelease && !isSalesOrderIssued(order) ? (itemId: string) => pickLine(order.id, itemId) : undefined,
  }
}
