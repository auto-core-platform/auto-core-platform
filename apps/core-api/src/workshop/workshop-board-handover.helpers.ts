import { ConflictException } from '@nestjs/common';
import { WorkshopTaskStatus } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { lockWorkshopTasks } from '../purchase/purchase-lock.helpers.js';

/** Requested date outside ± 5 years around today (AUT-1914). */
export const WORKSHOP_DATE_OUT_OF_RANGE = 'WORKSHOP_DATE_OUT_OF_RANGE';

export const WORKSHOP_BOARD_ERROR_CODES = {
  HANDOVER_CONFIRMATION_REQUIRED:
    'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED',
  ASSIGNMENT_CHANGED: 'WORKSHOP_BOARD_ASSIGNMENT_CHANGED',
  ASSIGNMENT_REMOVED: 'WORKSHOP_BOARD_ASSIGNMENT_REMOVED',
  MECHANIC_NOT_AT_SITE: 'WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE',
  ORDER_NOT_FOUND: 'WORKSHOP_BOARD_ORDER_NOT_FOUND',
  ORDER_NOT_ACTIVE: 'WORKSHOP_BOARD_ORDER_NOT_ACTIVE',
  MECHANIC_NOT_FOUND: 'WORKSHOP_BOARD_MECHANIC_NOT_FOUND',
  MECHANIC_INACTIVE: 'WORKSHOP_BOARD_MECHANIC_INACTIVE',
  MECHANIC_WRONG_ROLE: 'WORKSHOP_BOARD_MECHANIC_WRONG_ROLE',
  BAY_NOT_FOUND: 'WORKSHOP_BOARD_BAY_NOT_FOUND',
  BAY_INACTIVE: 'WORKSHOP_BOARD_BAY_INACTIVE',
  MECHANIC_NOT_ABSENT: 'WORKSHOP_BOARD_MECHANIC_NOT_ABSENT',
} as const;

export type BoardHandoverMode = 'ALL' | 'OPEN_TASKS_ONLY';

export interface RunningBoardWork {
  /** Tasks that follow the order's mechanic and are started or have open labor time. */
  taskIds: string[];
  /** Open labor entries (ended_at = null) on those tasks. */
  entries: { id: string; employeeId: string; taskId: string }[];
}

export const NO_RUNNING_BOARD_WORK: RunningBoardWork = {
  taskIds: [],
  entries: [],
};

/**
 * Started work that follows the order's mechanic. A task with its own mechanic keeps
 * that mechanic when the order moves, so it is not affected by a handover.
 */
export async function findRunningBoardWork(
  db: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<RunningBoardWork> {
  const tasks = await db.workshopTask.findMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      mechanic_id: null,
    },
    select: { id: true, status: true },
  });
  if (tasks.length === 0) return NO_RUNNING_BOARD_WORK;

  const entries = await db.laborEntry.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_id: { in: tasks.map((task) => task.id) },
      ended_at: null,
    },
    select: { id: true, employee_id: true, workshop_task_id: true },
  });
  const withOpenTime = new Set(entries.map((entry) => entry.workshop_task_id));

  return {
    taskIds: tasks
      .filter(
        (task) =>
          task.status === WorkshopTaskStatus.IN_PROGRESS ||
          withOpenTime.has(task.id),
      )
      .map((task) => task.id),
    entries: entries.map((entry) => ({
      id: entry.id,
      employeeId: entry.employee_id,
      taskId: entry.workshop_task_id,
    })),
  };
}

export function assertHandoverConfirmed(
  running: RunningBoardWork,
  handover: BoardHandoverMode | undefined,
): void {
  if (running.taskIds.length === 0 || handover) return;
  throw new ConflictException({
    code: WORKSHOP_BOARD_ERROR_CODES.HANDOVER_CONFIRMATION_REQUIRED,
    message: 'The order has started work. Confirm the handover.',
  });
}

/**
 * ALL ends the open labor time and lets the started tasks follow the order.
 * OPEN_TASKS_ONLY pins the started tasks (and their open time) to the previous mechanic.
 */
export async function applyBoardHandover(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    handover: BoardHandoverMode;
    running: RunningBoardWork;
    previousMechanicId: string | null;
  },
): Promise<void> {
  const { tenantId, handover, running, previousMechanicId } = params;
  if (running.taskIds.length === 0) return;

  if (handover === 'ALL') {
    if (running.entries.length === 0) return;
    await tx.laborEntry.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: running.entries.map((entry) => entry.id) },
        ended_at: null,
      },
      data: { ended_at: new Date() },
    });
    return;
  }

  // By id, as every other writer of several tasks.
  await lockWorkshopTasks(tx, tenantId, running.taskIds);
  for (const taskId of running.taskIds) {
    const owner =
      running.entries.find((entry) => entry.taskId === taskId)?.employeeId ??
      previousMechanicId;
    if (!owner) continue;
    await tx.workshopTask.updateMany({
      where: { id: taskId, tenant_id: tenantId },
      data: { mechanic_id: owner },
    });
  }
}
