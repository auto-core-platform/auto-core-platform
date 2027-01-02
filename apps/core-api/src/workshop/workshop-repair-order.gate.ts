import {
  Prisma,
  RepairOrderRequirement,
  WorkshopEstimateStatus,
  WorkshopOrderPurpose,
  WorkshopRepairOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { repairOrderRequiredException } from './workshop-repair-order.errors.js';

type OrderRef = { tenantId: string; orderId: string };

/** A signed repair order of the order, however it was signed. */
export async function hasSignedRepairOrder(
  db: Pick<Prisma.TransactionClient, 'workshopRepairOrder'>,
  { tenantId, orderId }: OrderRef,
): Promise<boolean> {
  const row = await db.workshopRepairOrder.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: WorkshopRepairOrderStatus.SIGNED,
    },
    select: { id: true },
  });
  return Boolean(row);
}

/** An approved estimate counts as the order (a revoked approval sets its version back). */
export async function hasApprovedEstimate(
  db: Pick<Prisma.TransactionClient, 'workshopEstimateVersion'>,
  { tenantId, orderId }: OrderRef,
): Promise<boolean> {
  const row = await db.workshopEstimateVersion.findFirst({
    where: {
      tenant_id: tenantId,
      status: WorkshopEstimateStatus.APPROVED,
      estimate: { workshop_order_id: orderId },
    },
    select: { id: true },
  });
  return Boolean(row);
}

/** A task beyond "not started" or any labor time: such an order is never held back. */
export async function hasStartedWork(
  tx: Pick<Prisma.TransactionClient, 'workshopTask' | 'laborEntry'>,
  { tenantId, orderId }: OrderRef,
): Promise<boolean> {
  const task = await tx.workshopTask.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: { not: WorkshopTaskStatus.NOT_STARTED },
      customer_declined_at: null,
    },
    select: { id: true },
  });
  if (task) return true;
  const labor = await tx.laborEntry.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_task: { workshop_order_id: orderId },
    },
    select: { id: true },
  });
  return Boolean(labor);
}

/**
 * AUT-4909: with "required" on the legal entity, work on an order starts only with a signed repair order, an approved
 * estimate or a recorded reason. An order already in work is not blocked, and internal orders never are.
 */
export async function assertRepairOrderAllowsWorkStart(
  tx: Prisma.TransactionClient,
  ref: OrderRef,
): Promise<void> {
  // site-scope-exempt: probe of the order whose task the caller already resolved in this transaction
  const order = await tx.workshopOrder.findFirst({
    where: { id: ref.orderId, tenant_id: ref.tenantId },
    select: {
      purpose: true,
      repair_order_waived_at: true,
      site: {
        select: {
          legal_entity: { select: { repair_order_requirement: true } },
        },
      },
    },
  });
  const requirement = order?.site?.legal_entity?.repair_order_requirement;
  if (requirement !== RepairOrderRequirement.REQUIRED) return;
  if (order?.purpose === WorkshopOrderPurpose.STOCK_PREP) return;
  if (order?.repair_order_waived_at) return;
  if (await hasSignedRepairOrder(tx, ref)) return;
  if (await hasApprovedEstimate(tx, ref)) return;
  if (await hasStartedWork(tx, ref)) return;
  throw repairOrderRequiredException();
}
