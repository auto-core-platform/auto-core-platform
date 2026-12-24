import type { Invoice } from '@/api/types'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'

const sameNumber = (a: number, b: string | number): boolean => Math.abs(a - Number(b)) < 0.005

const isCustomerBearer = (bearer: string | null | undefined): boolean => !bearer || bearer === 'CUSTOMER'

/** Warranty, goodwill and internal lines are split out of the customer draft: only the server can compare those. */
function isCustomerOnly(groups: GroupedCheckoutTask[], invoice: Pick<Invoice, 'cost_bearer'>): boolean {
  return (
    isCustomerBearer(invoice.cost_bearer) &&
    groups.every(
      (group) => isCustomerBearer(group.task.cost_bearer) && group.lines.every((line) => isCustomerBearer(line.lineItem.costBearer)),
    )
  )
}

/**
 * True when the order's billable lines no longer match the draft's lines (added, removed, other quantity or price),
 * so the regenerate action is known to be needed before the server refuses the issue. Only a draft can be stale.
 * Orders with other cost bearers (split invoicing) are left to the server, which refuses a stale issue.
 */
export function isDraftStale(
  groups: GroupedCheckoutTask[],
  invoice: Pick<Invoice, 'status' | 'items' | 'cost_bearer'> | null | undefined,
): boolean {
  if (invoice?.status !== 'DRAFT' || !isCustomerOnly(groups, invoice)) return false
  const draftLines = new Map(
    invoice.items.filter((item) => item.workshop_task_line_item_id).map((item) => [item.workshop_task_line_item_id, item]),
  )
  const orderLines = groups.flatMap((group) => group.lines.map((line) => line.lineItem))
  // A deleted order line leaves its draft line behind without a link (AUT-4051).
  if (invoice.items.some((item) => !item.workshop_task_line_item_id && item.is_shop_supplies === false)) return true
  if (orderLines.length !== draftLines.size) return true
  return orderLines.some((line) => {
    const item = draftLines.get(line.id)
    return !item || !sameNumber(line.qty, item.quantity) || !sameNumber(line.unitPrice, item.unit_price)
  })
}
