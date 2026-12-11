import type { WorkshopOrder } from '@/api/types'
import type { FilterParam } from '@/hooks/useDataTableQuery'
import { getRequiredPartLines, hasOpenPickQuantity } from './pick-utils'

/** Pick progress of an order as the parts desk reads it: nothing, some lines or all lines staged. */
export type PickStagingState = 'open' | 'partial' | 'ready'

export const PICK_PROGRESS_FILTER_FIELD = 'pickState'

export interface PickStagingProgress {
  /** Lines already staged or consumed. */
  done: number
  /** Pickable lines without the cancelled ones. */
  total: number
  state: PickStagingState
}

const DONE_EXECUTION_STATUSES = new Set<string>(['STAGED', 'CONSUMED'])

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
  return { done, total: lines.length, state }
}

/** Comma-joined facet value from the table filter; an empty or unknown selection keeps every order. */
function matchesPickProgressFilter(order: WorkshopOrder, filterValue: string | undefined): boolean {
  const selected = (filterValue ?? '').split(',').filter(Boolean)
  return selected.length === 0 || selected.includes(getPickStagingProgress(order).state)
}

/** The progress facet is applied here, not by the orders endpoint. */
export function withoutPickProgressFilter(filters: FilterParam[] | undefined): FilterParam[] {
  return (filters ?? []).filter((filter) => filter.field !== PICK_PROGRESS_FILTER_FIELD)
}

/** Pick queue membership (open pick lines) narrowed by the progress facet. */
export function selectPickQueueOrders(orders: WorkshopOrder[], filters: FilterParam[] | undefined): WorkshopOrder[] {
  const facet = filters?.find((filter) => filter.field === PICK_PROGRESS_FILTER_FIELD)?.value
  return orders.filter((order) => hasOpenPickQuantity(order) && matchesPickProgressFilter(order, facet))
}
