import type { Prisma } from '@prisma/client';
import { lockWorkshopTasks } from '../purchase/purchase-lock.helpers.js';

interface OrderScope {
  tenantId: string;
  orderId: string;
}

/**
 * Locks every task of the order, for a write that changes more than one of them. Call it first in the transaction: a
 * mechanic action or billing that holds a task goes on to lock the order row, so a caller that already holds the order
 * row, or a new task on it, must not wait for a task.
 */
export async function lockAllTasksOfOrder(
  tx: Prisma.TransactionClient,
  { tenantId, orderId }: OrderScope,
): Promise<void> {
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { id: true },
  });
  await lockWorkshopTasks(
    tx,
    tenantId,
    tasks.map((task) => task.id),
  );
}
