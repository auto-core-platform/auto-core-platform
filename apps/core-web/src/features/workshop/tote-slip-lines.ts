import type { WorkshopOrder } from '@/api/types'
import { getPickDrawerLines, type WorkshopPickDrawerLine } from './pick-quantities'

export type ToteSlipLine = WorkshopPickDrawerLine & {
  /** In the box now: staged and not yet taken out (AUT-4092), unlike `pickedQuantity`. */
  stagedQuantity: number
}

/**
 * Positions of the tote slip. A cancelled line (e.g. a replaced part) is never open; it stays only while something of
 * it is still in the box.
 */
export function getToteSlipLines(order: WorkshopOrder): ToteSlipLine[] {
  const items = (order.tasks ?? []).flatMap((task) => task.lineItems ?? [])
  const stagedById = new Map(items.map((item) => [item.id, Number(item.stagedQty ?? 0) || 0]))
  const cancelled = new Set(
    items
      .filter((item) => item.partExecutionStatus === 'CANCELLED')
      .map((item) => item.id),
  )
  return getPickDrawerLines(order).flatMap((drawerLine) => {
    const line = { ...drawerLine, stagedQuantity: stagedById.get(drawerLine.workshopTaskLineItemId) ?? 0 }
    if (!cancelled.has(line.workshopTaskLineItemId)) return [line]
    return line.pickedQuantity > 0 ? [{ ...line, openQuantity: 0 }] : []
  })
}
