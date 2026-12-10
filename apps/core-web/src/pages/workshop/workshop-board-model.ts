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

/** Presence is today's state: on another day's board every mechanic reads as UNKNOWN (no status line, no hint). */
export function withoutBoardPresence(
  resourcesData: WorkshopResourcesResponse | undefined,
): WorkshopResourcesResponse | undefined {
  if (!resourcesData) return resourcesData
  return {
    ...resourcesData,
    mechanics: resourcesData.mechanics.map((mechanic) => ({
      ...mechanic,
      presenceStatus: 'UNKNOWN' as const,
      presentSince: null,
      leaveUntil: null,
    })),
  }
}

/** Columns of the active view: mechanics or bays. */
export function pickBoardResources(
  resourcesData: WorkshopResourcesResponse | undefined,
  viewMode: BoardViewMode,
): Array<{ id: string; name: string }> {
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
 * One column per active resource, plus "Unassigned" (no resource) and, only when needed,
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
    ...(reassignOrders.length > 0
      ? [{ id: WORKSHOP_BOARD_REASSIGN_COLUMN_ID, label: reassignLabel, orders: reassignOrders }]
      : []),
    ...resourceCols,
    { id: WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID, label: unassignedLabel, orders: unassignedOrders },
  ]
}
