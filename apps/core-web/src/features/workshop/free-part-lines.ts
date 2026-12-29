import type { WorkshopOrder } from '@/api/types'

export interface WorkshopFreePartLine {
  lineItemId: string
  taskTitle: string
  itemNo: string
  description: string
  quantity: number
}

/**
 * AUT-4089: parts without a catalog article that still wait for the parts desk (advisor free text or mechanic
 * request). They cannot be picked, but the order is not fully staged while one is open. Same rule as the server.
 */
export function getFreePartLines(order: WorkshopOrder | null | undefined): WorkshopFreePartLine[] {
  return (order?.tasks ?? []).flatMap((task) =>
    (task.lineItems ?? [])
      .filter(
        (line) =>
          line.type === 'PART' &&
          !line.catalogItemId &&
          !line.pickExcluded &&
          !line.standardFeeId &&
          Number(line.qty) > 0 &&
          (!line.partExecutionStatus || line.partExecutionStatus === 'REQUESTED'),
      )
      .map((line) => ({
        lineItemId: line.id,
        taskTitle: task.title,
        itemNo: line.itemNo,
        description: line.description,
        quantity: Number(line.qty),
      })),
  )
}
