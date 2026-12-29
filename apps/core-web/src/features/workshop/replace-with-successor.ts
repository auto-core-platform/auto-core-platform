import type { PartSuccessor } from '@/api/workshop-part-successors'
import type { WorkshopOrder } from '@/api/types'
import type { TaskLineItemInput } from '@/pages/workshop/hooks/useWorkshopTaskLineItems'
import { partBrandDescription } from '@/lib/part-line-text'

/**
 * A part line that nothing has been done with yet: not picked, issued, ordered or deducted. A package line is left
 * out: a new line cannot keep the package price and the package link.
 */
export function canReplaceWithSuccessor(line: {
  type?: string
  deductionReason?: string | null
  partExecutionStatus?: string | null
  stagedQty?: number | null
  consumedQty?: number | null
  onOrderQty?: number | null
  priceSource?: string | null
  packageVersionId?: string | null
  packageGroupId?: string | null
}): boolean {
  if (line.type !== 'PART' || line.deductionReason) return false
  if (line.priceSource === 'PACKAGE' || line.packageVersionId || line.packageGroupId) return false
  if (line.partExecutionStatus && line.partExecutionStatus !== 'PENDING_PICK') return false
  return !((line.stagedQty ?? 0) > 0 || (line.consumedQty ?? 0) > 0 || (line.onOrderQty ?? 0) > 0)
}

/** The part lines of the order that have a successor. */
export function supersededLines(order: Pick<WorkshopOrder, 'tasks'>, successors: ReadonlyMap<string, PartSuccessor>) {
  return (order.tasks ?? []).flatMap((task) =>
    (task.lineItems ?? []).flatMap((line) => {
      const successor = line.catalogItemId ? successors.get(line.catalogItemId) : undefined
      return successor && line.id && line.type === 'PART' ? [{ task, line: { ...line, id: line.id }, successor }] : []
    }),
  )
}

/** The successor as a new line: the server prices it, a price set by hand stays. */
function successorLine(old: TaskLineItemInput, successor: PartSuccessor): TaskLineItemInput {
  const manual = old.priceSource === 'MANUAL'
  return {
    type: 'PART',
    itemNo: successor.supplierPartNumber,
    description: partBrandDescription(successor.brand, successor.description),
    qty: old.qty,
    unitPrice: manual ? old.unitPrice : (successor.retailPrice ?? 0),
    catalogItemId: successor.catalogItemId,
    priceSource: manual ? 'MANUAL' : 'COMMON_PRICE',
    taxRate: old.taxRate,
    taxReason: old.taxReason,
    lineDiscountPercent: old.lineDiscountPercent,
    lineDiscountAmount: old.lineDiscountAmount,
    // Who pays stays with the line; a new line sends it only when marked as set.
    ...(old.costBearer ? { bearerEdited: true, costBearer: old.costBearer, customerSharePct: old.customerSharePct } : {}),
  }
}

/** The task's lines with the successor in the place of the old line. */
export function replaceLineWithSuccessor(lines: TaskLineItemInput[], lineId: string, successor: PartSuccessor): TaskLineItemInput[] {
  return lines.map((line) => (line.id === lineId ? successorLine(line, successor) : line))
}
