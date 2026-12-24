import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';

/** A planned order whose last staged part went back lets go of its box, so no empty box stays occupied (AUT-4079). */
export async function releaseEmptyPlannedOrderTote(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  // Lock first: a concurrent pick that already holds the order row commits before the count below.
  await lockWorkshopOrderForUpdate(tx, tenantId, orderId);
  const staged = await tx.partsReservation.count({
    where: {
      tenant_id: tenantId,
      quantity_staged: { gt: 0 },
      workshop_task_line_item: {
        workshop_task: { workshop_order_id: orderId },
      },
    },
  });
  if (staged > 0) return;
  await tx.workshopOrder.updateMany({
    where: {
      id: orderId,
      tenant_id: tenantId,
      status: WorkshopOrderStatus.SCHEDULED,
    },
    data: { staging_location_id: null },
  });
}
