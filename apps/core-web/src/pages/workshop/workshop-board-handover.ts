import type { AssignBoardPayload, BoardOrder } from '@/api/workshop'

export const BOARD_HANDOVER_CONFIRMATION_CODE = 'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED'

export type BoardHandoverMode = NonNullable<AssignBoardPayload['handover']>

/**
 * Adds the assignment the user saw to a change (AUT-3747), only for the field that changes. The server answers 409
 * instead of overwriting when someone else changed it since. Without the order nothing was seen, so nothing is checked.
 */
export function withExpectedBoardState(payload: AssignBoardPayload, order: BoardOrder | undefined): AssignBoardPayload {
  if (!order) return payload
  return {
    ...payload,
    ...(payload.mechanicId !== undefined && { expectedMechanicId: order.mechanicId ?? null }),
    ...(payload.bayId !== undefined && { expectedBayId: order.bayId ?? null }),
  }
}

/** Started work that follows the order's mechanic and moves with the card. */
export function findStartedTaskTitles(order: BoardOrder | undefined, payload: AssignBoardPayload): string[] {
  if (!order || payload.mechanicId === undefined || payload.mechanicId === order.mechanicId) return []
  return order.tasks
    .filter((task) => task.status === 'IN_PROGRESS' && !task.mechanicId)
    .map((task) => task.title)
}

/** Names of the mechanics that own tasks of this order other than the order's own mechanic. */
export function findForeignTaskMechanicNames(
  order: BoardOrder,
  mechanicNameById: ReadonlyMap<string, string>,
  unknownLabel: string,
): string[] {
  const names = new Set<string>()
  for (const task of order.tasks) {
    if (!task.mechanicId || task.mechanicId === order.mechanicId) continue
    names.add(mechanicNameById.get(task.mechanicId) ?? unknownLabel)
  }
  return [...names]
}

/** A planned (SCHEDULED, dated) order that loses its bay keeps its slot but drops to "Nicht zugewiesen": ask first (AUT-2512). */
export function isScheduledBayRemoval(order: BoardOrder | undefined, payload: AssignBoardPayload): boolean {
  return (
    payload.bayId === null &&
    order?.status === 'SCHEDULED' &&
    Boolean(order.bayId) &&
    Boolean(order.scheduledStartAt)
  )
}
