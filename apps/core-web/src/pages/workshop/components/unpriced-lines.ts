import type { Invoice, WorkshopTask } from '@/api/types'
import { isPackageTextLine } from '@/lib/package-text-line'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'

/** AUT-4066: the billing lines at 0, before a draft exists or while it is checked. */
export function unpricedCheckoutLines(groups: GroupedCheckoutTask[]) {
  return groups.flatMap((group) =>
    group.lines
      .filter((line) => line.lineItem.unitPrice === 0 && !isPackageTextLine(line.lineItem))
      .map((line) => ({ key: line.rowKey, description: line.lineItem.description })),
  )
}

/**
 * The lines at 0 of the invoice being issued. The automatic shop supplies line and the package text lines of the
 * order (an invoice item only names its order line) are not among them.
 */
export function unpricedInvoiceLines(invoice: Invoice | null | undefined, orderTasks: WorkshopTask[] = []) {
  const textLineIds = new Set(
    orderTasks.flatMap((task) => (task.lineItems ?? []).filter(isPackageTextLine).map((line) => line.id)),
  )
  return (invoice?.items ?? [])
    .filter((item) => !item.is_shop_supplies && Number(item.unit_price) === 0)
    .filter((item) => !textLineIds.has(item.workshop_task_line_item_id ?? ''))
    .map((item) => ({ key: item.id, description: item.description }))
}
