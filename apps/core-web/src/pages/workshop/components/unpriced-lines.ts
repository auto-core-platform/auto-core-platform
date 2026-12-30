import type { Invoice, WorkshopTask } from '@/api/types'
import { isPackageTextLine } from '@/lib/package-text-line'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'

/** A price of 0 is meant on a package text line and on a line marked free (AUT-4775). */
const isPriceMeant = (line: NonNullable<WorkshopTask['lineItems']>[number]) => isPackageTextLine(line) || Boolean(line.isFreeOfCharge)

const isPriceMissing = (line: GroupedCheckoutTask['lines'][number]['lineItem']) =>
  line.unitPrice === 0 && !isPackageTextLine(line) && !line.isFreeOfCharge

/** AUT-4066: the billing lines at 0, before a draft exists or while it is checked. */
export function unpricedCheckoutLines(groups: GroupedCheckoutTask[]) {
  return groups.flatMap((group) =>
    group.lines
      .filter((line) => isPriceMissing(line.lineItem))
      .map((line) => ({ key: line.rowKey, description: line.lineItem.description })),
  )
}

/**
 * The lines at 0 of the invoice being issued. The automatic shop supplies line, the package text lines and the free
 * lines of the order (an invoice item only names its order line) are not among them.
 */
export function unpricedInvoiceLines(invoice: Invoice | null | undefined, orderTasks: WorkshopTask[] = []) {
  const meantLineIds = new Set(
    orderTasks.flatMap((task) => (task.lineItems ?? []).filter(isPriceMeant).map((line) => line.id)),
  )
  return (invoice?.items ?? [])
    .filter((item) => !item.is_shop_supplies && Number(item.unit_price) === 0)
    .filter((item) => !meantLineIds.has(item.workshop_task_line_item_id ?? ''))
    .map((item) => ({ key: item.id, description: item.description }))
}
