import { ConflictException } from '@nestjs/common';
import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { assertEstimateApprovedOrAcknowledged } from './workshop-estimate-approval-gate.js';
import { requireSafetyDefectAnswer } from './workshop-safety-defect.js';

/**
 * AUT-3886: whether an order may be completed by a change that did not ask anybody, e.g. a note or a customer's
 * decision: the car is in the workshop, the estimate gate passes and no "Kunde informiert?" is open. A completed
 * order has answered this already.
 */
export async function completesWithoutAsking(
  tx: Prisma.TransactionClient,
  {
    tenantId,
    siteId,
    orderId,
  }: { tenantId: string; siteId: string; orderId: string },
): Promise<boolean> {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { status: true, car_with_customer_since: true },
  });
  if (order?.status === WorkshopOrderStatus.COMPLETED) return true;
  if (order?.car_with_customer_since) return false;
  try {
    await assertEstimateApprovedOrAcknowledged(tx, { tenantId, orderId });
    await requireSafetyDefectAnswer(tx, {
      tenantId,
      orderId,
      answer: undefined,
      actorUserId: () => Promise.resolve(null),
    });
    return true;
  } catch (error) {
    if (error instanceof ConflictException) return false;
    throw error;
  }
}
