import type { BoardOrder } from '@/api/workshop'
import { statusColumnIdOf } from './workshop-board-model'

export type BoardNextStep = NonNullable<BoardOrder['nextStep']>

/** What the member may do; the API guards both again. */
export type BoardStepAccess = { canAccept: boolean; canFinish: boolean }

/** Why a step is not possible; each one has a short text under `board.step.blocked`. */
export type BoardStepBlock =
  | 'noReturn'
  | 'derived'
  | 'automatic'
  | 'acceptFirst'
  | 'openTasks'
  | 'noTasks'
  | 'carAway'
  | 'noPermission'

const API_BLOCKS = {
  NO_TASKS: 'noTasks',
  OPEN_TASKS: 'openTasks',
  CAR_WITH_CUSTOMER: 'carAway',
} as const

/** The server's next step of the order, when the member may run it. */
export function offeredBoardStep(order: BoardOrder, access: BoardStepAccess): BoardNextStep | null {
  const step = order.nextStep
  if (!step) return null
  return (step.kind === 'ACCEPT' ? access.canAccept : access.canFinish) ? step : null
}

export function boardStepBlockOf(step: BoardNextStep): BoardStepBlock | null {
  return step.blockedReason ? API_BLOCKS[step.blockedReason] : null
}

/** Status view: the column only the accept step reaches. */
function intakeBlockOf(step: BoardNextStep, access: BoardStepAccess): BoardStepBlock | null {
  if (step.kind !== 'ACCEPT') return 'noReturn'
  return access.canAccept ? null : 'noPermission'
}

/** Status view: the column only the finish step reaches. */
function doneBlockOf(step: BoardNextStep, access: BoardStepAccess): BoardStepBlock | null {
  if (step.kind !== 'FINISH') return 'acceptFirst'
  return access.canFinish ? boardStepBlockOf(step) : 'noPermission'
}

/**
 * Why a card cannot be dropped on a status column; null when it can, or when the card already sits there.
 * No column stands for invoiced, so invoicing is never a drop.
 */
export function statusDropBlockOf(order: BoardOrder, columnId: string, access: BoardStepAccess): BoardStepBlock | null {
  const step = order.nextStep
  if (!step || columnId === statusColumnIdOf(order)) return null
  if (columnId === 'intake') return intakeBlockOf(step, access)
  if (columnId === 'done') return doneBlockOf(step, access)
  if (columnId === 'waiting') return 'automatic'
  return columnId === 'inProgress' ? 'derived' : 'noReturn'
}

/** True when dropping the card on this column runs its step. */
export function isStatusStepDrop(order: BoardOrder, columnId: string, access: BoardStepAccess): boolean {
  return (
    offeredBoardStep(order, access) !== null &&
    columnId !== statusColumnIdOf(order) &&
    statusDropBlockOf(order, columnId, access) === null
  )
}
