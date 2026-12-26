import { ConflictException } from '@nestjs/common';
import type { PartsReservationStatus, Prisma } from '@prisma/client';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';
import type { UndoSnapshot } from './purchase-replacement.snapshot.js';

type Tx = Prisma.TransactionClient;

function blocked(): ConflictException {
  return new ConflictException({
    code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_UNDO_BLOCKED,
    message:
      'The new part was already received or the lines changed. Reverse the goods receipt instead.',
  });
}

/** Undo only while nothing of the new part arrived, was billed, or was worked on. */
async function assertUntouched(
  tx: Tx,
  tenantId: string,
  newItemIds: string[],
  snapshot: UndoSnapshot,
): Promise<void> {
  const where = { tenant_id: tenantId, id: { in: newItemIds } };
  const [lines, receiptLines, invoiceLines, jobLines, salesLines] =
    await Promise.all([
      tx.purchaseOrderItem.findMany({
        where,
        select: { quantity_received: true, quantity_replaced: true },
      }),
      tx.purchaseReceiptLine.count({
        where: {
          tenant_id: tenantId,
          purchase_order_item_id: { in: newItemIds },
        },
      }),
      tx.purchaseInvoiceLine.count({
        where: {
          tenant_id: tenantId,
          purchase_order_item_id: { in: newItemIds },
        },
      }),
      tx.workshopTaskLineItem.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: snapshot.workshopLines.map((line) => line.id) },
        },
        select: { id: true, quantity: true, catalog_item_id: true },
      }),
      tx.salesOrderItem.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: snapshot.salesLines.map((line) => line.id) },
        },
        select: { id: true, quantity: true, catalog_item_id: true },
      }),
    ]);
  const moved = lines.some(
    (l) => l.quantity_received.gt(0) || l.quantity_replaced.gt(0),
  );
  const edited = (
    current: typeof jobLines,
    stored: UndoSnapshot['workshopLines'] | UndoSnapshot['salesLines'],
  ) =>
    stored.some(({ id, after }) => {
      const line = current.find((row) => row.id === id);
      return (
        !line ||
        !line.quantity.eq(after.quantity) ||
        line.catalog_item_id !== after.catalog_item_id
      );
    });
  if (
    moved ||
    receiptLines > 0 ||
    invoiceLines > 0 ||
    edited(jobLines, snapshot.workshopLines) ||
    edited(salesLines, snapshot.salesLines)
  ) {
    throw blocked();
  }
}

/** The new lines of the replacement and what hangs on them. */
async function removeCreated(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<void> {
  const scoped = (ids: string[]) => ({
    where: { tenant_id: tenantId, id: { in: ids } },
  });
  await tx.partsReservation.deleteMany(scoped(snapshot.createdReservationIds));
  await tx.workshopTaskLineItem.deleteMany(
    scoped(snapshot.createdWorkshopLineIds),
  );
}

async function restoreReservations(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<void> {
  for (const { id, before } of snapshot.reservations) {
    await tx.partsReservation.updateMany({
      where: { id, tenant_id: tenantId },
      data: {
        quantity: before.quantity,
        status: before.status as PartsReservationStatus,
        purchase_order_item_id: before.purchase_order_item_id,
        detached_at: before.detached ? new Date() : null,
      },
    });
  }
}

async function restoreJobAndCounterLines(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<void> {
  for (const { id, before } of snapshot.workshopLines) {
    await tx.workshopTaskLineItem.updateMany({
      where: { id, tenant_id: tenantId },
      data: before as Prisma.WorkshopTaskLineItemUncheckedUpdateManyInput,
    });
  }
  for (const { id, before } of snapshot.salesLines) {
    await tx.salesOrderItem.updateMany({
      where: { id, tenant_id: tenantId },
      data: before,
    });
  }
  await tx.salesOrderItem.deleteMany({
    where: { tenant_id: tenantId, id: { in: snapshot.createdSalesLineIds } },
  });
  for (const { id, total_amount } of snapshot.salesOrders) {
    await tx.salesOrder.updateMany({
      where: { id, tenant_id: tenantId },
      data: { total_amount },
    });
  }
  const tasks = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: snapshot.workshopLines.map((line) => line.id) },
    },
    select: { workshop_task_id: true },
  });
  await tx.workshopTask.updateMany({
    where: {
      tenant_id: tenantId,
      id: { in: tasks.map((t) => t.workshop_task_id) },
    },
    data: { line_items_version: { increment: 1 } },
  });
}

/** Puts back what the replacement changed, from the snapshot taken when it was confirmed. */
export async function undoReplacement(
  tx: Tx,
  tenantId: string,
  replacement: {
    id: string;
    newItemIds: string[];
    snapshot: UndoSnapshot;
  },
): Promise<void> {
  const { snapshot } = replacement;
  const newItemIds = [...new Set(replacement.newItemIds)];
  await assertUntouched(tx, tenantId, newItemIds, snapshot);
  await removeCreated(tx, tenantId, snapshot);
  await restoreReservations(tx, tenantId, snapshot);
  await restoreJobAndCounterLines(tx, tenantId, snapshot);
  await tx.purchaseOrderReplacement.deleteMany({
    where: { id: replacement.id, tenant_id: tenantId },
  });
  await tx.purchaseOrderItem.deleteMany({
    where: { tenant_id: tenantId, id: { in: newItemIds } },
  });
  for (const { id, ...before } of snapshot.orderLines) {
    await tx.purchaseOrderItem.updateMany({
      where: { id, tenant_id: tenantId },
      data: before,
    });
  }
  if (snapshot.successor) {
    await tx.catalogItem.updateMany({
      where: { id: snapshot.successor.itemId, tenant_id: tenantId },
      data: { superseded_by_id: snapshot.successor.previous },
    });
  }
}
