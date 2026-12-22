import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import type { BoardAssignmentTarget, BoardOrder, WorkshopResourcesResponse } from '@/api/workshop'
import type { BoardPresence } from './workshop-board-presence'
import { sortOrdersByScheduledStart } from './workshop-board-schedule'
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
): WorkshopBoardColumnModel[] {
  const resourceIdOf = (order: BoardOrder) =>
    viewMode === 'mechanic' ? order.mechanicId : order.bayId
  const knownIds = new Set(resourceList.map((resource) => resource.id))

  const resourceCols = resourceList.map((resource) => ({
    id: resource.id,
    label: resource.name,
    orders: sortOrdersByScheduledStart(orders.filter((order) => resourceIdOf(order) === resource.id)),
    presence: resource.presenceStatus && resource.presenceStatus !== 'UNKNOWN'
      ? {
          presenceStatus: resource.presenceStatus,
          presentSince: resource.presentSince ?? null,
          leaveUntil: resource.leaveUntil ?? null,
          leaveDayPart: resource.leaveDayPart ?? null,
        }
      : undefined,
  }))
  const unassignedOrders = sortOrdersByScheduledStart(orders.filter((order) => !resourceIdOf(order)))
  const reassignOrders = sortOrdersByScheduledStart(
    orders.filter((order) => {
      const id = resourceIdOf(order)
      return Boolean(id) && !knownIds.has(id as string)
    }),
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

const PARTS_WAIT_RANK = { missing: 0, paused: 1, notPicked: 2, none: 3 } as const

function isFinishedOrder(order: BoardOrder): boolean {
  return order.status === 'COMPLETED' || order.status === 'INVOICED'
}

/** An unfinished task that stands still because of parts, by task status or by pause reason. */
function hasTaskWaitingOnParts(order: BoardOrder): boolean {
  return order.tasks.some(
    (task) => task.status !== 'DONE' && (task.status === 'WAITING_PARTS' || task.pauseReason === 'WAITING_PARTS'),
  )
}

/** Why an open order waits on parts, most urgent first: missing, paused for parts, not picked yet. */
function partsWaitRank(order: BoardOrder): number {
  if (isFinishedOrder(order)) return PARTS_WAIT_RANK.none
  if (order.partsStatus === 'SHORTAGE') return PARTS_WAIT_RANK.missing
  if (hasTaskWaitingOnParts(order)) return PARTS_WAIT_RANK.paused
  return order.partsStatus === 'WAITING' ? PARTS_WAIT_RANK.notPicked : PARTS_WAIT_RANK.none
}

/** The one rule for "waits on parts", shared by the "Teile wartend" filter and the "Wartet" lane. */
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
 * "Waiting" collects every open order that is stuck on parts or on the customer (a task waits for approval).
 * Finished orders are never waiting.
 */
export function isWaitingOrder(order: BoardOrder): boolean {
  if (isFinishedOrder(order)) return false
  return isWaitingOnParts(order) || order.tasks.some((task) => task.status === 'WAITING_CUSTOMER')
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
): WorkshopBoardColumnModel[] {
  return WORKSHOP_BOARD_STATUS_COLUMN_IDS.map((id) => ({
    id,
    label: labelOf(id),
    orders: sortOrdersByScheduledStart(orders.filter((order) => statusColumnIdOf(order) === id)),
  }))
}
