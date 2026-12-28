import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import type { BoardAssignmentTarget, BoardOrder, WorkshopResourcesResponse } from '@/api/workshop'
import type { BoardPresence } from './workshop-board-presence'
import { sortBoardOrders } from './workshop-board-order-sort'
import {
  WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
  WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID,
} from './workshop-board-announcements'

export type WorkshopBoardColumnModel = {
  id: string
  label: string
  orders: BoardOrder[]
  /** Mechanic view only: today's presence of the column's mechanic. */
  presence?: BoardPresence
}

/** Columns of the active view: mechanics or bays (none in the status view). */
export function pickBoardResources(
  resourcesData: WorkshopResourcesResponse | undefined,
  viewMode: BoardViewMode,
): Array<{ id: string; name: string }> {
  if (viewMode === 'status') return []
  return (viewMode === 'mechanic' ? resourcesData?.mechanics : resourcesData?.bays) ?? []
}

export function buildQuickAssignTargets(
  resourcesData: WorkshopResourcesResponse | undefined,
): BoardAssignmentTarget[] {
  const mechanicTargets = (resourcesData?.mechanics ?? []).map((mechanic) => ({
    kind: 'mechanic' as const,
    id: mechanic.id,
    label: mechanic.name,
  }))
  const bayTargets = (resourcesData?.bays ?? []).map((bay) => ({
    kind: 'bay' as const,
    id: bay.id,
    label: bay.name,
  }))
  return [...mechanicTargets, ...bayTargets]
}

/**
 * "Unassigned" (no resource) comes first so the distribution lane is always visible, then, only when needed,
 * "Reassign" for orders pointing at a resource that is not in the list (inactive, deleted or the
 * resource list failed to load). Every order lands in exactly one column.
 */
export function buildWorkshopBoardColumns(
  viewMode: BoardViewMode,
  resourceList: Array<{ id: string; name: string } & Partial<BoardPresence>>,
  orders: BoardOrder[],
  unassignedLabel: string,
  reassignLabel: string,
  nowMs: number = Date.now(),
): WorkshopBoardColumnModel[] {
  const resourceIdOf = (order: BoardOrder) =>
    viewMode === 'mechanic' ? order.mechanicId : order.bayId
  const knownIds = new Set(resourceList.map((resource) => resource.id))

  const resourceCols = resourceList.map((resource) => ({
    id: resource.id,
    label: resource.name,
    orders: sortBoardOrders(orders.filter((order) => resourceIdOf(order) === resource.id), nowMs),
    presence: resource.presenceStatus && resource.presenceStatus !== 'UNKNOWN'
      ? {
          presenceStatus: resource.presenceStatus,
          presentSince: resource.presentSince ?? null,
          leaveUntil: resource.leaveUntil ?? null,
          leaveDayPart: resource.leaveDayPart ?? null,
        }
      : undefined,
  }))
  const unassignedOrders = sortBoardOrders(orders.filter((order) => !resourceIdOf(order)), nowMs)
  const reassignOrders = sortBoardOrders(
    orders.filter((order) => {
      const id = resourceIdOf(order)
      return Boolean(id) && !knownIds.has(id as string)
    }),
    nowMs,
  )

  return [
    { id: WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID, label: unassignedLabel, orders: unassignedOrders },
    ...(reassignOrders.length > 0
      ? [{ id: WORKSHOP_BOARD_REASSIGN_COLUMN_ID, label: reassignLabel, orders: reassignOrders }]
      : []),
    ...resourceCols,
  ]
}

export type WorkshopBoardStatusColumnId = 'scheduled' | 'intake' | 'inProgress' | 'waiting' | 'done'

export const WORKSHOP_BOARD_STATUS_COLUMN_IDS: readonly WorkshopBoardStatusColumnId[] = [
  'scheduled',
  'intake',
  'inProgress',
  'waiting',
  'done',
]

export type WaitingReason = 'estimatePending' | 'partsMissing' | 'pausedParts' | 'pausedCustomer'

/** Stock is short at the staging location, or a mechanic's part request is still open. "Not picked yet" is not missing. */
function hasMissingParts(order: BoardOrder): boolean {
  if (order.partsStatus === 'SHORTAGE') return true
  return order.tasks.some((task) =>
    task.lineItems.some((line) => line.type === 'PART' && line.partExecutionStatus === 'REQUESTED'),
  )
}

/** An unfinished task that stands still because of parts, by task status or by pause reason. */
function hasTaskWaitingOnParts(order: BoardOrder): boolean {
  return order.tasks.some(
    (task) => task.status !== 'DONE' && (task.status === 'WAITING_PARTS' || task.pauseReason === 'WAITING_PARTS'),
  )
}

const PARTS_WAIT_RANK = { missing: 0, paused: 1, notPicked: 2, none: 3 } as const

/** Why an open order waits on parts, most urgent first: missing, paused for parts, not picked yet. */
function partsWaitRank(order: BoardOrder): number {
  if (order.status === 'COMPLETED' || order.status === 'INVOICED') return PARTS_WAIT_RANK.none
  if (hasMissingParts(order)) return PARTS_WAIT_RANK.missing
  if (hasTaskWaitingOnParts(order)) return PARTS_WAIT_RANK.paused
  return order.partsStatus === 'WAITING' ? PARTS_WAIT_RANK.notPicked : PARTS_WAIT_RANK.none
}

/**
 * The "Teile" filter: missing parts and pauses for parts, judged like the "Wartet" lane, plus parts that are
 * not picked yet (they alone do not put an order into that lane).
 */
export function isWaitingOnParts(order: BoardOrder): boolean {
  return partsWaitRank(order) !== PARTS_WAIT_RANK.none
}

/** With the parts filter on, each lane lists missing parts first; equal ranks keep their schedule order. */
export function sortColumnsByPartsWait(
  columns: WorkshopBoardColumnModel[],
  partsWaiting: boolean,
): WorkshopBoardColumnModel[] {
  if (!partsWaiting) return columns
  return columns.map((column) => ({
    ...column,
    orders: [...column.orders].sort((a, b) => partsWaitRank(a) - partsWaitRank(b)),
  }))
}

/**
 * Why an order is stuck: estimate sent and undecided, parts missing, or work paused for parts or the customer.
 * Only orders in the workshop can wait: a planned appointment stays planned, a finished order stays done.
 */
export function waitingReasonsOf(order: BoardOrder): WaitingReason[] {
  if (order.status !== 'INTAKE' && order.status !== 'IN_PROGRESS') return []
  const reasons: Array<[WaitingReason, boolean]> = [
    ['estimatePending', order.estimateState === 'PENDING'],
    ['partsMissing', hasMissingParts(order)],
    ['pausedParts', hasTaskWaitingOnParts(order)],
    ['pausedCustomer', order.tasks.some((task) => task.status === 'WAITING_CUSTOMER')],
  ]
  return reasons.filter(([, applies]) => applies).map(([reason]) => reason)
}

const CUSTOMER_REASONS: readonly WaitingReason[] = ['estimatePending', 'pausedCustomer']

/** The "Kunde" filter: the customer has to decide or answer before work goes on. */
export function isWaitingOnCustomer(order: BoardOrder): boolean {
  return waitingReasonsOf(order).some((reason) => CUSTOMER_REASONS.includes(reason))
}

export function isWaitingOrder(order: BoardOrder): boolean {
  return waitingReasonsOf(order).length > 0
}

export function statusColumnIdOf(order: BoardOrder): WorkshopBoardStatusColumnId {
  if (isWaitingOrder(order)) return 'waiting'
  switch (order.status) {
    case 'SCHEDULED':
      return 'scheduled'
    case 'INTAKE':
      return 'intake'
    case 'IN_PROGRESS':
      return 'inProgress'
    default:
      return 'done'
  }
}

/** Fixed status lanes (also when empty) so the counts read at a glance. Every order lands in exactly one lane. */
export function buildWorkshopBoardStatusColumns(
  orders: BoardOrder[],
  labelOf: (id: WorkshopBoardStatusColumnId) => string,
  nowMs: number = Date.now(),
): WorkshopBoardColumnModel[] {
  return WORKSHOP_BOARD_STATUS_COLUMN_IDS.map((id) => ({
    id,
    label: labelOf(id),
    orders: sortBoardOrders(orders.filter((order) => statusColumnIdOf(order) === id), nowMs),
  }))
}
