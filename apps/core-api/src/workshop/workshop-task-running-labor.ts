import { ConflictException } from '@nestjs/common';
import {
  LaborPauseReason,
  type Prisma,
  WorkshopTaskStatus,
} from '@prisma/client';

/** AUT-3185: the office moves a task off IN_PROGRESS while a mechanic still has time running on it. */
export const WORKSHOP_TASK_LABOR_RUNNING = 'WORKSHOP_TASK_LABOR_RUNNING';

/**
 * A status change away from IN_PROGRESS must not leave open labor time on the task. Without `endOpenLabor` the
 * change stops with 409 and names the mechanics; with it the open entries are closed in the caller's transaction.
 */
export async function endRunningLaborForStatusChange(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    taskId: string;
    currentStatus: WorkshopTaskStatus;
    nextStatus: WorkshopTaskStatus | undefined;
    endOpenLabor: boolean | undefined;
  },
): Promise<void> {
  const { tenantId, taskId, currentStatus, nextStatus } = params;
  if (
    nextStatus === undefined ||
    nextStatus === currentStatus ||
    nextStatus === WorkshopTaskStatus.IN_PROGRESS
  ) {
    return;
  }
  const open = await tx.laborEntry.findMany({
    where: { tenant_id: tenantId, workshop_task_id: taskId, ended_at: null },
    select: { id: true, employee: { select: { name: true } } },
    orderBy: { started_at: 'asc' },
  });
  if (open.length === 0) {
    return;
  }
  if (params.endOpenLabor !== true) {
    throw new ConflictException({
      code: WORKSHOP_TASK_LABOR_RUNNING,
      message: 'A mechanic is working on this task. End the time first.',
      mechanicName: open.map((entry) => entry.employee.name).join(', '),
    });
  }
  await tx.laborEntry.updateMany({
    where: {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      ended_at: null,
      id: { in: open.map((entry) => entry.id) },
    },
    data: { ended_at: new Date(), pause_reason: LaborPauseReason.OTHER },
  });
}
