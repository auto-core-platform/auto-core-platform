import type { WorkshopOrder } from '@/api/types'
import { getRequiredPartLines, type WorkshopRequiredPartLine } from './pick-utils'

/** Pick progress of an order as the parts desk reads it: nothing, some lines or all lines staged. */
export type PickStagingState = 'open' | 'partial' | 'ready'

export const PICK_PROGRESS_FILTER_FIELD = 'pickState'

export interface PickStagingProgress {
  /** Lines already staged or consumed. */
  done: number
  /** Pickable lines without the cancelled ones. */
  total: number
  state: PickStagingState
  /** Set for an order with one pickable line that is staged only in part, e.g. 2 of 3 (AUT-4076). */
  quantity?: { picked: number; required: number }
}

const DONE_EXECUTION_STATUSES = new Set<string>(['STAGED', 'CONSUMED'])

/** Quantities of different parts are never summed, so only a lone line shows them. */
function singleLineQuantity(
  order: WorkshopOrder | null | undefined,
  lines: WorkshopRequiredPartLine[],
  done: number,
): Pick<PickStagingProgress, 'quantity'> {
  if (lines.length !== 1 || done > 0) return {}
  const [line] = lines
  const lineItem = order?.tasks
    ?.flatMap((task) => task.lineItems ?? [])
    .find((item) => item.id === line.workshopTaskLineItemId)
  const picked = Number(lineItem?.pickedQty ?? 0)
  if (!(picked > 0 && picked < line.requiredQuantity)) return {}
  return { quantity: { picked, required: line.requiredQuantity } }
}

export function getPickStagingProgress(order: WorkshopOrder | null | undefined): PickStagingProgress {
  const statusByLineId = new Map<string, string | null | undefined>()
  for (const task of order?.tasks ?? []) {
    for (const lineItem of task.lineItems ?? []) {
      statusByLineId.set(lineItem.id, lineItem.partExecutionStatus)
    }
  }

  const lines = getRequiredPartLines(order).filter(
    (line) => statusByLineId.get(line.workshopTaskLineItemId) !== 'CANCELLED',
  )
  const done = lines.filter((line) => {
    const status = statusByLineId.get(line.workshopTaskLineItemId)
    return status != null && DONE_EXECUTION_STATUSES.has(status)
  }).length
  const state: PickStagingState = done === 0 ? 'open' : done < lines.length ? 'partial' : 'ready'
  return { done, total: lines.length, state, ...singleLineQuantity(order, lines, done) }
}
