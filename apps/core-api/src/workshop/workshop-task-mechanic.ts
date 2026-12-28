import type { Prisma } from '@prisma/client';
import { assertAssignableBoardResources } from './workshop-board-assign.helpers.js';
import { endOpenTaskLabor } from './workshop-task-running-labor.js';

/**
 * AUT-4739: a change of the task's own mechanic. A new one must be assignable at the site; time that someone
 * else than the mechanic who now does the task has running is ended only with `endOpenLabor` (409 otherwise).
 */
export async function prepareTaskMechanicChange(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    taskId: string;
    currentMechanicId: string | null;
    orderMechanicId: string | null;
    mechanicId: string | null | undefined;
    endOpenLabor: boolean | undefined;
  },
): Promise<void> {
  const { tenantId, siteId, taskId, mechanicId } = params;
  if (mechanicId === undefined || mechanicId === params.currentMechanicId) {
    return;
  }
  await assertAssignableBoardResources({ tx, tenantId, siteId, mechanicId });
  await endOpenTaskLabor(tx, {
    tenantId,
    taskId,
    endOpenLabor: params.endOpenLabor,
    keepEmployeeId: mechanicId ?? params.orderMechanicId,
  });
}
