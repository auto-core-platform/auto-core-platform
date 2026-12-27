import {
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { ConflictError } from '../common/errors/application-errors.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  lockPartsReservations,
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
  lockWorkshopTaskLineItems,
  lockWorkshopTasks,
} from './purchase-lock.helpers.js';
import {
  determinePostReceiptStatus,
  determineReceivedReservationStatus,
} from './purchase-receipt.helpers.js';
import { unstagedToteCost } from './purchase-receipt-cost.helpers.js';
import { releaseEmptyOrderTote } from '../workshop/workshop-order-tote.js';

import Decimal = Prisma.Decimal;

/** Shared by the scanner reversal (ADR-0044 section 7) and the reversal of a goods receipt (AUT-3287). */

/** Same lock order as a receipt: tasks, task lines, reservations, order header, order lines. */
export async function lockOrderForReversal(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: {
    id: string;
    items: ReadonlyArray<{
      id: string;
      parts_reservation: {
        id: string;
        workshop_task_line_item: { id: string; workshop_task_id: string };
      } | null;
    }>;
  },
  otherReservationIds: readonly string[] = [],
): Promise<void> {
  const reservations = order.items.flatMap(
    (item) => item.parts_reservation ?? [],
  );
  await lockWorkshopTasks(tx, tenantId, [
    ...new Set(
      reservations.map((r) => r.workshop_task_line_item.workshop_task_id),
    ),
  ]);
  await lockWorkshopTaskLineItems(tx, tenantId, [
    ...new Set(reservations.map((r) => r.workshop_task_line_item.id)),
  ]);
  await lockPartsReservations(tx, tenantId, [
    ...new Set([...reservations.map((r) => r.id), ...otherReservationIds]),
  ]);
  await lockPurchaseOrderHeader(tx, tenantId, order.id);
  await lockPurchaseOrderItems(
    tx,
    tenantId,
    order.items.map((item) => item.id),
  );
}

/** Undoes the job-tote staging of a reserved line: received and staged go down, a covered slice is ORDERED again. */
export async function undoReceiptStaging(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reservation: {
    id: string;
    quantity: Decimal;
    quantity_received: Decimal;
    quantity_staged?: Decimal;
    tote_cost_basis?: Decimal | null;
    workshop_task_line_item: { id: string; workshop_task_id: string };
  },
  quantity: Decimal,
  /** Cost the reversed delivery was booked with (AUT-3291). */
  unitCost?: Decimal | null,
): Promise<void> {
  const averaged = unstagedToteCost(
    {
      quantity: reservation.quantity_staged,
      cost: reservation.tote_cost_basis,
    },
    quantity,
    unitCost,
  );
  const remaining = reservation.quantity_received.sub(quantity);
  const result = await tx.partsReservation.updateMany({
    where: {
      id: reservation.id,
      tenant_id: tenantId,
      status: {
        in: [PartsReservationStatus.ORDERED, PartsReservationStatus.STAGED],
      },
      detached_at: null,
      quantity_received: reservation.quantity_received,
    },
    data: {
      quantity_received: { decrement: quantity },
      quantity_staged: { decrement: quantity },
      status: determineReceivedReservationStatus(
        reservation.quantity,
        remaining,
      ),
      ...(remaining.lte(0) ? { tote_cost_basis: null } : {}),
      ...(averaged ? { tote_cost_basis: averaged } : {}),
    },
  });
  if (result.count !== 1) {
    throw new ConflictError('The reservation changed. Try again.');
  }
  if (remaining.lt(reservation.quantity)) {
    // Not fully in the tote any more: the line is open again (AUT-2760).
    await tx.workshopTaskLineItem.updateMany({
      where: {
        tenant_id: tenantId,
        id: reservation.workshop_task_line_item.id,
        part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
      },
      data: {
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      },
    });
  }
  await bumpTaskVersion(
    tx,
    tenantId,
    reservation.workshop_task_line_item.workshop_task_id,
  );
  const task = await tx.workshopTask.findFirstOrThrow({
    where: {
      tenant_id: tenantId,
      id: reservation.workshop_task_line_item.workshop_task_id,
    },
    select: { workshop_order_id: true },
  });
  await releaseEmptyOrderTote(tx, tenantId, task.workshop_order_id);
}

export async function bumpTaskVersion(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
): Promise<void> {
  await tx.workshopTask.updateMany({
    where: { tenant_id: tenantId, id: taskId },
    data: { line_items_version: { increment: 1 } },
  });
}

/** The order status that follows from the received quantities after a reversal. */
export async function applyReversedReceiptStatus(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: { id: string; status: PurchaseOrderStatus },
): Promise<void> {
  const items = await tx.purchaseOrderItem.findMany({
    where: { tenant_id: tenantId, purchase_order_id: order.id },
    select: { quantity: true, quantity_received: true },
  });
  const next = determinePostReceiptStatus(items, order.status);
  if (next === order.status) {
    return;
  }
  await guardedStatusUpdate(bindStatusUpdateMany(tx.purchaseOrder), {
    id: order.id,
    tenantId,
    from: order.status,
    to: next,
    conflictMessage:
      'Purchase order status changed concurrently. Please refresh and try again.',
  });
}
