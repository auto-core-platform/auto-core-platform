import type { WorkshopOrder } from '@/api/types'
import { formatQuantity } from '@/lib/format/display'
import { getRequiredPartLines, type WorkshopRequiredPartLine } from './pick-utils'

/**
 * Picked/open derivation lives outside pick-utils so the startup bundle
 * does not grow (AUT-1025 budget).
 */
export interface WorkshopPickDrawerLine extends WorkshopRequiredPartLine {
  /** Already staged or consumed (AUT-2041). */
  pickedQuantity: number
  /** Still to pick: required minus picked, never negative. */
  openQuantity: number
}

export function getPickDrawerLines(order: WorkshopOrder | null | undefined): WorkshopPickDrawerLine[] {
  const pickedById = new Map<string, number>()
  for (const task of order?.tasks ?? []) {
    for (const lineItem of task.lineItems ?? []) {
      pickedById.set(lineItem.id, Math.max(0, Number(lineItem.pickedQty ?? 0) || 0))
    }
  }

  return getRequiredPartLines(order).map((line) => {
    const pickedQuantity = pickedById.get(line.workshopTaskLineItemId) ?? 0
    return { ...line, pickedQuantity, openQuantity: Math.max(0, line.requiredQuantity - pickedQuantity) }
  })
}

export function getTotalOpenQuantity(lines: WorkshopPickDrawerLine[]): number {
  return lines.reduce((sum, line) => sum + line.openQuantity, 0)
}

/** Row error for a quantity above the open one; `available` offers the open quantity when it is whole and > 0. */
export function overOpenLineError(
  line: WorkshopPickDrawerLine,
  quantity: number,
  text: (values: { itemNo: string; requested: string; open: string }) => string,
) {
  if (quantity <= line.openQuantity) return null
  const open = line.openQuantity
  return {
    lineId: line.workshopTaskLineItemId,
    available: open > 0 && Number.isInteger(open) ? open : null,
    text: text({ itemNo: line.itemNo, requested: formatQuantity(quantity), open: formatQuantity(open) }),
  }
}
