import type { Invoice } from '@/api/types'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'

const sameNumber = (a: number, b: string | number): boolean => Math.abs(a - Number(b)) < 0.005

/**
 * True when the order's billable lines no longer match the draft's lines (added, removed, other quantity or price),
 * so the regenerate action is known to be needed before the server refuses the issue. Only a draft can be stale.
 */
export function isDraftStale(
  groups: GroupedCheckoutTask[],
  invoice: Pick<Invoice, 'status' | 'items'> | null | undefined,
): boolean {
  if (invoice?.status !== 'DRAFT') return false
  const draftLines = new Map(
    invoice.items.filter((item) => item.workshop_task_line_item_id).map((item) => [item.workshop_task_line_item_id, item]),
  )
  const orderLines = groups.flatMap((group) => group.lines.map((line) => line.lineItem))
  if (orderLines.length !== draftLines.size) return true
  return orderLines.some((line) => {
    const item = draftLines.get(line.id)
    return !item || !sameNumber(line.qty, item.quantity) || !sameNumber(line.unitPrice, item.unit_price)
  })
}
