import { UnprocessableEntityException } from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { OPEN_WORKSHOP_ORDER_STATUSES } from '../../parts-requisition/parts-requisition-lifecycle.types.js';
import { lineAllocationRoom } from '../../parts-requisition/parts-requisition-lifecycle.validation.js';
import { assertNewLineNotBilled } from '../../workshop/workshop-billed-lines.js';
import { orderPartPriceColumns } from '../../workshop/workshop-line-pricing.js';
import {
  assertOrderLineSumWithinCapAfterAdd,
  toCapAmounts,
} from '../../workshop/workshop-line-total-cap.js';
import { lockWorkshopTasks } from '../purchase-lock.helpers.js';
import { PURCHASE_ERROR_CODES } from '../purchase.constants.js';
import { proposeCoreLines } from '../../workshop/workshop-core-lines.js';

export interface JobPart {
  purchaseOrderItemId: string;
  catalogItemId: string;
  sku: string;
  name: string;
  quantity: Prisma.Decimal;
  unitCost: Prisma.Decimal | null;
}

interface JobScope {
  tenantId: string;
  siteId: string;
  workshopOrderId: string;
}

/**
 * Every task this receipt touches: those of its job, and those behind the reserved lines of the open orders it books
 * on, which may belong to other jobs. Billing locks tasks, then the site: call this before the site lock.
 */
export async function lockReceiptTasks(
  tx: Prisma.TransactionClient,
  {
    tenantId,
    siteId,
    workshopOrderId,
    purchaseOrderItemIds,
  }: Omit<JobScope, 'workshopOrderId'> & {
    workshopOrderId: string | undefined;
    purchaseOrderItemIds: string[];
  },
): Promise<void> {
  const jobTasks = workshopOrderId
    ? await tx.workshopTask.findMany({
        where: {
          tenant_id: tenantId,
          workshop_order_id: workshopOrderId,
          workshop_order: { site_id: siteId },
        },
        select: { id: true },
      })
    : [];
  const reserved = purchaseOrderItemIds.length
    ? await tx.partsReservation.findMany({
        where: {
          tenant_id: tenantId,
          purchase_order_item: {
            purchase_order: {
              site_id: siteId,
              items: { some: { id: { in: purchaseOrderItemIds } } },
            },
          },
        },
        select: {
          workshop_task_line_item: { select: { workshop_task_id: true } },
        },
      })
    : [];
  await lockWorkshopTasks(tx, tenantId, [
    ...jobTasks.map((task) => task.id),
    ...reserved.map((row) => row.workshop_task_line_item.workshop_task_id),
  ]);
}

async function loadJobTasks(tx: Prisma.TransactionClient, scope: JobScope) {
  const order = await tx.workshopOrder.findFirst({
    where: {
      id: scope.workshopOrderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      status: { in: [...OPEN_WORKSHOP_ORDER_STATUSES] },
    },
    select: {
      tasks: {
        orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      },
    },
  });
  if (!order) {
    throw new UnprocessableEntityException({
      code: PURCHASE_ERROR_CODES.DIRECT_RECEIPT_JOB_CLOSED,
      message: 'The workshop order is not open in this site.',
    });
  }
  if (order.tasks.length === 0) {
    throw new UnprocessableEntityException({
      code: PURCHASE_ERROR_CODES.DIRECT_RECEIPT_JOB_WITHOUT_TASK,
      message: 'Add a task to the workshop order first.',
    });
  }
  return order.tasks.map((task) => task.id);
}

/** A part line of the job that already waits for this part and has room for the whole quantity. */
async function findPlannedLine(
  tx: Prisma.TransactionClient,
  scope: JobScope,
  part: JobPart,
): Promise<string | null> {
  const lines = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: scope.tenantId,
      type: WorkshopLineItemType.PART,
      catalog_item_id: part.catalogItemId,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      workshop_task: { workshop_order_id: scope.workshopOrderId },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      quantity: true,
      parts_reservations: { where: { tenant_id: scope.tenantId } },
    },
  });
  const line = lines.find((candidate) =>
    lineAllocationRoom(candidate.quantity, candidate.parts_reservations).gte(
      part.quantity,
    ),
  );
  return line?.id ?? null;
}

async function createJobLine(
  tx: Prisma.TransactionClient,
  scope: JobScope,
  taskId: string,
  part: JobPart,
): Promise<string> {
  const data: Prisma.WorkshopTaskLineItemUncheckedCreateInput = {
    tenant_id: scope.tenantId,
    workshop_task_id: taskId,
    type: WorkshopLineItemType.PART,
    part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    item_no: part.sku,
    description: part.name,
    quantity: part.quantity,
    catalog_item_id: part.catalogItemId,
    cost_price_est: part.unitCost,
    ...(await orderPartPriceColumns(
      tx,
      {
        tenantId: scope.tenantId,
        siteId: scope.siteId,
        orderId: scope.workshopOrderId,
        taskId,
      },
      part.catalogItemId,
    )),
  };
  await assertOrderLineSumWithinCapAfterAdd(tx, {
    tenantId: scope.tenantId,
    siteId: scope.siteId,
    orderId: scope.workshopOrderId,
    added: [toCapAmounts(data)],
  });
  await assertNewLineNotBilled(tx, scope.tenantId, taskId);
  const line = await tx.workshopTaskLineItem.create({
    data,
    select: { id: true },
  });
  await proposeCoreLines(tx, { tenantId: scope.tenantId, lineIds: [line.id] });
  return line.id;
}

/**
 * Reserves each ordered part for the workshop order, so the receipt that follows puts it into the job's tote (or
 * holds it in the bin) like any part ordered for a job. A planned line with room takes it, else a line is added.
 */
export async function reserveForJob(
  tx: Prisma.TransactionClient,
  scope: JobScope,
  parts: JobPart[],
): Promise<void> {
  const taskIds = await loadJobTasks(tx, scope);
  await lockWorkshopTasks(tx, scope.tenantId, taskIds);
  for (const part of parts) {
    const lineId =
      (await findPlannedLine(tx, scope, part)) ??
      (await createJobLine(tx, scope, taskIds[0], part));
    await tx.partsReservation.create({
      data: {
        tenant_id: scope.tenantId,
        workshop_task_line_item_id: lineId,
        quantity: part.quantity,
        kind: PartsReservationKind.REQUISITION,
        status: PartsReservationStatus.ORDERED,
        purchase_order_item_id: part.purchaseOrderItemId,
      },
    });
  }
}
