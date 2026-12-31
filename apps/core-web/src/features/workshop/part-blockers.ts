import type { WorkshopOrder } from '@/api/types'

export type PartBlockerLine = {
  id: string
  itemNo?: string
  description?: string
  qty: number
  stagedQty?: number
  consumedQty?: number
  /** Unit of the catalog item; missing counts as pieces. */
  unit?: string
  returnLocationId?: string | null
  returnLocationLabel?: string | null
  onOrderQty?: number
  catalogItemId?: string | null
  partExecutionStatus?: string | null
  blocksCompletion?: boolean
}

/** The next step of a blocking part: cancel the request, pick it, or issue (entnehmen) the staged part. */
export type PartBlockerAction = 'CANCEL_REQUEST' | 'PICK' | 'ISSUE'

/**
 * Part lines of a task that keep it from being completed. The server decides (`blocksCompletion` mirrors the gate of
 * the 409 `WORKSHOP_TASK_PARTS_INCOMPLETE`), so dialog and server never disagree (AUT-2404).
 */
export function blockingPartLines(order: Pick<WorkshopOrder, 'tasks'>, taskId: string): PartBlockerLine[] {
  const task = (order.tasks ?? []).find((candidate) => candidate.id === taskId)
  return (task?.lineItems ?? []).flatMap((line) =>
    line.type === 'PART' && line.blocksCompletion === true && line.id
      ? [{ ...line, id: line.id, qty: line.qty ?? 0 }]
      : [],
  )
}

export function partBlockerAction(line: PartBlockerLine): PartBlockerAction {
  if (line.partExecutionStatus === 'REQUESTED' && !line.catalogItemId) return 'CANCEL_REQUEST'
  return line.partExecutionStatus === 'STAGED' ? 'ISSUE' : 'PICK'
}

export function partBlockerName(line: PartBlockerLine): string {
  return [line.itemNo, line.description].filter(Boolean).join(' ')
}

export function partBlockerLabel(line: PartBlockerLine): string {
  return `${partBlockerName(line)} × ${line.qty}`
}
