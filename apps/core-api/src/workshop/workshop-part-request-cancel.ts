import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  type Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { syncLinkedCoreLines } from './workshop-core-lines.js';
import { assertLinesNotBilled } from './workshop-billed-line.guard.js';
import { writePartLineAudit } from './workshop-part-line-audit.js';

export const WORKSHOP_PART_REQUEST_NOT_OPEN = 'WORKSHOP_PART_REQUEST_NOT_OPEN';

/**
 * Cancels an open free-text part request (REQUESTED -> CANCELLED) with an audit row (AUT-2506). The state is
 * claimed conditionally, so a request the parts desk links at the same moment cannot be cancelled twice.
 * The Prisma realtime extension emits WORKSHOP_TASK_LINE_ITEM for the update. Returns the order id.
 */
export async function cancelOpenPartRequest(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    lineItemId: string;
    /** Set by the mechanic route: the line must belong to this task. */
    taskId?: string;
    source: string;
  },
): Promise<{ orderId: string; taskId: string }> {
  const { tenantId, siteId, lineItemId, taskId, source } = params;
  const line = await tx.workshopTaskLineItem.findFirst({
    where: {
      id: lineItemId,
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      ...(taskId ? { workshop_task_id: taskId } : {}),
      workshop_task: { workshop_order: { site_id: siteId } },
    },
    select: {
      id: true,
      description: true,
      quantity: true,
      catalog_item_id: true,
      part_execution_status: true,
      workshop_task_id: true,
      workshop_task: { select: { workshop_order_id: true } },
    },
  });
  if (!line) {
    throw new NotFoundException(`Part request ${lineItemId} was not found`);
  }
  await assertLinesNotBilled(tx, tenantId, [line.id]);
  const claimed = await tx.workshopTaskLineItem.updateMany({
    where: {
      id: line.id,
      tenant_id: tenantId,
      catalog_item_id: null,
      part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
    },
    data: { part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED },
  });
  if (claimed.count !== 1) {
    throw new ConflictException({
      code: WORKSHOP_PART_REQUEST_NOT_OPEN,
      message: 'Only open part requests can be cancelled.',
    });
  }
  // AUT-644: a deposit added by hand to the requested part is cancelled with it.
  await syncLinkedCoreLines(tx, tenantId, line.workshop_task_id);
  await tx.workshopTask.updateMany({
    where: { id: line.workshop_task_id, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
  await writePartLineAudit(tx, {
    tenantId,
    lineId: line.id,
    label: line.description,
    source,
    before: {
      part_execution_status: line.part_execution_status,
      quantity: Number(line.quantity),
    },
    after: {
      part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
    },
  });
  return {
    orderId: line.workshop_task.workshop_order_id,
    taskId: line.workshop_task_id,
  };
}
