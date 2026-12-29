import type { WorkshopOrder } from '@/api/types'
import { getFreePartLines } from './free-part-lines'
import { getRequiredPartLines, type WorkshopRequiredPartLine } from './pick-utils'

/** Pick progress of an order as the parts desk reads it: nothing, something or all lines staged. */
export type PickStagingState = 'open' | 'partial' | 'ready'

export const PICK_PROGRESS_FILTER_FIELD = 'pickState'

export interface PickStagingProgress {
  /** Lines already staged or consumed. */
  done: number
  /** Pickable lines without the cancelled ones. */
  total: number
  state: PickStagingState
  /** Lines with something in the box that are not fully staged yet (AUT-4093). */
  started: number
  /** Set for an order with one pickable line that is staged only in part, e.g. 2 of 3 (AUT-4076). */
  quantity?: { picked: number; required: number }
}

const DONE_EXECUTION_STATUSES = new Set<string>(['STAGED', 'CONSUMED'])

/** Quantities of different parts are never summed, so only a lone line shows them. */
function singleLineQuantity(
  pickedByLineId: ReadonlyMap<string, number>,
  lines: WorkshopRequiredPartLine[],
  done: number,
): Pick<PickStagingProgress, 'quantity'> {
  if (lines.length !== 1 || done > 0) return {}
  const [line] = lines
  const picked = pickedByLineId.get(line.workshopTaskLineItemId) ?? 0
  if (!(picked > 0 && picked < line.requiredQuantity)) return {}
  return { quantity: { picked, required: line.requiredQuantity } }
}

export function getPickStagingProgress(order: WorkshopOrder | null | undefined): PickStagingProgress {
  const statusByLineId = new Map<string, string | null | undefined>()
  const pickedByLineId = new Map<string, number>()
  for (const task of order?.tasks ?? []) {
    for (const lineItem of task.lineItems ?? []) {
      statusByLineId.set(lineItem.id, lineItem.partExecutionStatus)
      pickedByLineId.set(lineItem.id, Number(lineItem.pickedQty ?? 0))
    }
  }

  const lines = getRequiredPartLines(order).filter(
    (line) => statusByLineId.get(line.workshopTaskLineItemId) !== 'CANCELLED',
  )
  const isDone = (line: WorkshopRequiredPartLine) =>
    DONE_EXECUTION_STATUSES.has(statusByLineId.get(line.workshopTaskLineItemId) ?? '')
  const done = lines.filter(isDone).length
  const started = lines.filter((line) => !isDone(line) && (pickedByLineId.get(line.workshopTaskLineItemId) ?? 0) > 0).length
  // Open free-text parts count as not staged, so the order never reads as complete (AUT-4089).
  const free = getFreePartLines(order).length
  const total = lines.length + free
  return {
    done,
    total,
    started,
    state: stagingState(done, started, total),
    ...(free === 0 ? singleLineQuantity(pickedByLineId, lines, done) : {}),
  }
}

function stagingState(done: number, started: number, total: number): PickStagingState {
  if (done === 0 && started === 0) return 'open'
  return done < total ? 'partial' : 'ready'
}
