import { Prisma, WorkshopTaskStatus } from '@prisma/client';
import { createPickerlInspection } from './workshop-pickerl.helpers.js';

/**
 * AUT-3886: a declined task that is approved later or reopened is ordinary work again. Its §57a checklist, which went
 * with the decline, comes back. Returns how many tasks were declined before.
 */
export async function takeBackDeclinedTasks(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    taskIds: string[];
    /** Set when the task is still closed by the decline; a reopening has set its status already. */
    status?: WorkshopTaskStatus;
  },
): Promise<number> {
  const { tenantId, orderId, taskIds, status } = params;
  const scope = { tenant_id: tenantId, workshop_order_id: orderId };
  const declined = await tx.workshopTask.findMany({
    where: {
      ...scope,
      id: { in: taskIds },
      customer_declined_at: { not: null },
    },
    select: { id: true, is_pickerl: true },
  });
  if (declined.length === 0) return 0;
  await tx.workshopTask.updateMany({
    where: { ...scope, id: { in: declined.map((task) => task.id) } },
    data: { customer_declined_at: null, ...(status ? { status } : {}) },
  });
  for (const task of declined.filter((row) => row.is_pickerl)) {
    await createPickerlInspection(tx, { tenantId, orderId, taskId: task.id });
  }
  return declined.length;
}
