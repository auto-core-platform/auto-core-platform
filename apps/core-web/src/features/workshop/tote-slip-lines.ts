import type { WorkshopOrder } from '@/api/types'
import { getPickDrawerLines, type WorkshopPickDrawerLine } from './pick-quantities'

/**
 * Positions of the tote slip. A cancelled line (e.g. a replaced part) is never open; it stays only while something of
 * it is still in the box.
 */
export function getToteSlipLines(order: WorkshopOrder): WorkshopPickDrawerLine[] {
  const cancelled = new Set(
    (order.tasks ?? [])
      .flatMap((task) => task.lineItems ?? [])
      .filter((item) => item.partExecutionStatus === 'CANCELLED')
      .map((item) => item.id),
  )
  return getPickDrawerLines(order).flatMap((line) => {
    if (!cancelled.has(line.workshopTaskLineItemId)) return [line]
    return line.pickedQuantity > 0 ? [{ ...line, openQuantity: 0 }] : []
  })
}
