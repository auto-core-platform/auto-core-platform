import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  WorkshopEstimateStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';
import type { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';
import { lockAllTasksOfOrder } from './workshop-order-tasks-lock.js';

export const ESTIMATE_ORDER_CLOSED_CODE = 'ESTIMATE_ORDER_CLOSED';

/** No estimate of a cancelled or invoiced order takes a decision any more (AUT-3873). */
export function isOrderClosedForDecision(status: WorkshopOrderStatus): boolean {
  return (
    status === WorkshopOrderStatus.CANCELLED ||
    status === WorkshopOrderStatus.INVOICED
  );
}

/**
 * Locks the order row for the rest of the transaction and reads its status after the lock, so a decision and a
 * cancellation or invoice of the same order run one after the other. The tasks come first: a decision goes on to
 * decline or freeze them, and work or a parts receipt that holds a task waits for the order row.
 */
export async function lockOrderAndCheckClosed(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<boolean> {
  await lockAllTasksOfOrder(tx, { tenantId, orderId });
  await lockWorkshopOrderForUpdate(tx, tenantId, orderId);
  const order = await tx.workshopOrder.findFirstOrThrow({
    where: { id: orderId, tenant_id: tenantId },
    select: { status: true },
  });
  return isOrderClosedForDecision(order.status);
}

/** 409 for a staff decision on an estimate of a closed order. */
export async function assertOrderOpenForDecision(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  if (await lockOrderAndCheckClosed(tx, tenantId, orderId)) {
    throw new ConflictException({
      code: ESTIMATE_ORDER_CLOSED_CODE,
      message:
        'The order is cancelled or invoiced. The estimate can no longer be decided.',
    });
  }
}

/** The versions that wait for an answer. A cancellation reads them before its transaction starts. */
export async function findSentEstimateVersionIds(
  client: Pick<Prisma.TransactionClient, 'workshopEstimateVersion'>,
  tenantId: string,
  orderId: string,
): Promise<string[]> {
  const sent = await client.workshopEstimateVersion.findMany({
    where: {
      tenant_id: tenantId,
      status: WorkshopEstimateStatus.SENT,
      estimate: { workshop_order_id: orderId },
    },
    select: { id: true },
  });
  return sent.map((version) => version.id);
}

/** An approval that committed while the cancellation waited for the order wins: the cancellation is refused. */
async function assertNoneApprovedMeanwhile(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sentBefore: string[],
): Promise<void> {
  if (sentBefore.length === 0) return;
  const approved = await tx.workshopEstimateVersion.findFirst({
    where: {
      tenant_id: tenantId,
      id: { in: sentBefore },
      status: WorkshopEstimateStatus.APPROVED,
    },
    select: { id: true },
  });
  if (approved) {
    throw new ConflictException(
      'Workshop order changed concurrently. Please refresh.',
    );
  }
}

/**
 * A cancelled order ends its sent estimate versions: they become EXPIRED and their open signature requests are
 * cancelled. Decided versions stay as they are. The caller holds the order row lock.
 */
export async function withdrawOpenEstimatesInTx(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    orderId: string;
    sentBefore: string[];
    signatures?: Pick<WorkshopEstimateSignatureService, 'cancelWithdrawnInTx'>;
  },
): Promise<void> {
  await assertNoneApprovedMeanwhile(tx, input.tenantId, input.sentBefore);
  const open = await findSentEstimateVersionIds(
    tx,
    input.tenantId,
    input.orderId,
  );
  for (const id of open) {
    await tx.workshopEstimateVersion.updateMany({
      where: {
        tenant_id: input.tenantId,
        id,
        status: WorkshopEstimateStatus.SENT,
      },
      data: { status: WorkshopEstimateStatus.EXPIRED },
    });
    await input.signatures?.cancelWithdrawnInTx(tx, {
      tenantId: input.tenantId,
      versionId: id,
    });
  }
}
