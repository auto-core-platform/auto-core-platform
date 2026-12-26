import { ConflictException } from '@nestjs/common';
import {
  PartsReservationStatus,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import { writeSalesOrderTotalFromLines } from '../sales/helpers/sales-order-update.helpers.js';
import { openPickQuantity } from '../sales/sales-order/sales-pick.helpers.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';
import type { UndoSnapshot } from './purchase-replacement.snapshot.js';

type Tx = Prisma.TransactionClient;

import Decimal = Prisma.Decimal;

function blocked(): ConflictException {
  return new ConflictException({
    code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_UNDO_BLOCKED,
    message:
      'The new part was received, picked or the lines changed since the replacement.',
  });
}

const jobLineIds = (snapshot: UndoSnapshot) => [
  ...snapshot.workshopLines.map((line) => line.id),
  ...snapshot.createdWorkshopLineIds,
];

/**
 * Per job line: units reserved on each order line, and units staged or used. Sums, so that a receipt and its
 * reversal (which may split a reservation) leave it as it was, while a pick or a release changes it.
 */
export async function reservationState(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<string[]> {
  const rows = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: jobLineIds(snapshot) },
    },
  });
  const sums = new Map<string, Decimal>();
  const add = (key: string, value: Decimal) => {
    if (!value.isZero()) sums.set(key, value.add(sums.get(key) ?? 0));
  };
  for (const row of rows) {
    const line = row.workshop_task_line_item_id;
    if (!row.detached_at && row.status !== PartsReservationStatus.CANCELLED) {
      add(`${line}:on:${row.purchase_order_item_id ?? '-'}`, row.quantity);
    }
    add(`${line}:staged`, row.quantity_staged);
    add(`${line}:used`, row.quantity_consumed);
  }
  return [...sums].map(([key, sum]) => `${key}=${sum.toString()}`).sort();
}

type Stored = Array<{
  id: string;
  after: { catalog_item_id: string | null; quantity: string };
}>;

type Current = {
  id: string;
  quantity: Decimal;
  catalog_item_id: string | null;
};

/** A line that existed before the replacement or was created by it no longer looks as written. */
function edited(current: Current[], stored: Stored): boolean {
  return stored.some(({ id, after }) => {
    const line = current.find((row) => row.id === id);
    return (
      !line ||
      !line.quantity.eq(after.quantity) ||
      line.catalog_item_id !== after.catalog_item_id
    );
  });
}

/** Goods of the new part were taken from stock for a counter line: deleting or reverting it would lose them. */
async function assertNotPicked(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<void> {
  const picks = await tx.salesOrderItemPick.findMany({
    where: {
      tenant_id: tenantId,
      sales_order_item_id: {
        in: [
          ...snapshot.salesLines.map((line) => line.id),
          ...snapshot.createdSalesLineIds,
        ],
      },
    },
  });
  const picked = picks.some((pick) => {
    // Picks of the old part on a line that kept some of its units stay valid.
    const kept = snapshot.salesLines.find(
      (line) => line.id === pick.sales_order_item_id,
    );
    return (
      openPickQuantity(pick).gt(0) &&
      pick.catalog_item_id !== kept?.before.catalog_item_id
    );
  });
  if (picked) throw blocked();
}

async function assertLinesUnchanged(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<void> {
  const select = { id: true, quantity: true, catalog_item_id: true };
  const [jobLines, salesLines, reserved] = await Promise.all([
    tx.workshopTaskLineItem.findMany({
      where: { tenant_id: tenantId, id: { in: jobLineIds(snapshot) } },
      select,
    }),
    tx.salesOrderItem.findMany({
      where: {
        tenant_id: tenantId,
        id: {
          in: [
            ...snapshot.salesLines.map((line) => line.id),
            ...snapshot.createdSalesLineIds,
          ],
        },
      },
      select: { ...select, sales_order: { select: { status: true } } },
    }),
    reservationState(tx, tenantId, snapshot),
  ]);
  const created = (ids: string[]) =>
    snapshot.createdLines.filter((line) => ids.includes(line.id));
  const closed = salesLines.some(
    ({ sales_order }) =>
      sales_order.status === SalesOrderStatus.INVOICED ||
      sales_order.status === SalesOrderStatus.CANCELLED,
  );
  if (
    closed ||
    reserved.join() !== snapshot.reservationState.join() ||
    edited(jobLines, [
      ...snapshot.workshopLines,
      ...created(snapshot.createdWorkshopLineIds),
    ]) ||
    edited(salesLines, [
      ...snapshot.salesLines,
      ...created(snapshot.createdSalesLineIds),
    ])
  ) {
    throw blocked();
  }
}

/** Undo only while nothing of the new part is in stock, billed, picked or edited. A reversed receipt is fine. */
async function assertUntouched(
  tx: Tx,
  tenantId: string,
  newItemIds: string[],
  snapshot: UndoSnapshot,
): Promise<void> {
  const ofNewLines = {
    tenant_id: tenantId,
    purchase_order_item_id: { in: newItemIds },
  };
  const [lines, receiptLines, invoiceLines] = await Promise.all([
    tx.purchaseOrderItem.findMany({
      where: { tenant_id: tenantId, id: { in: newItemIds } },
      select: { quantity_received: true, quantity_replaced: true },
    }),
    tx.purchaseReceiptLine.count({
      where: { ...ofNewLines, receipt: { reversed_at: null } },
    }),
    tx.purchaseInvoiceLine.count({ where: ofNewLines }),
  ]);
  const moved = lines.some(
    (l) => l.quantity_received.gt(0) || l.quantity_replaced.gt(0),
  );
  if (moved || receiptLines > 0 || invoiceLines > 0) throw blocked();
  await assertNotPicked(tx, tenantId, snapshot);
  await assertLinesUnchanged(tx, tenantId, snapshot);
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
  // From the stored lines: others may have been added or changed since the replacement.
  for (const id of snapshot.salesOrderIds) {
    await writeSalesOrderTotalFromLines(tx, { id, tenantId });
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

/**
 * Removes the new order lines. A line a (reversed) goods receipt names stays for that history, with quantity 0.
 */
async function removeNewOrderLines(
  tx: Tx,
  tenantId: string,
  newItemIds: string[],
): Promise<void> {
  const named = await tx.purchaseReceiptLine.findMany({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: { in: newItemIds },
    },
    select: { purchase_order_item_id: true },
  });
  const kept = new Set(named.map((line) => line.purchase_order_item_id));
  await tx.purchaseOrderItem.updateMany({
    where: { tenant_id: tenantId, id: { in: [...kept] } },
    data: { quantity: 0, sales_order_id: null, sales_order_item_id: null },
  });
  await tx.purchaseOrderItem.deleteMany({
    where: {
      tenant_id: tenantId,
      id: { in: newItemIds.filter((id) => !kept.has(id)) },
    },
  });
}

/** Gives the old lines their units back, as a difference: another replacement of the line may stay. */
async function restoreOldOrderLines(
  tx: Tx,
  tenantId: string,
  replacedUnits: ReadonlyMap<string, Decimal>,
  snapshot: UndoSnapshot,
): Promise<void> {
  for (const line of snapshot.orderLines) {
    const units = replacedUnits.get(line.id)!;
    await tx.purchaseOrderItem.updateMany({
      where: { id: line.id, tenant_id: tenantId },
      data: {
        quantity: { increment: units },
        quantity_replaced: { decrement: units },
      },
    });
    if (!line.sales_order_item_id) continue;
    await tx.purchaseOrderItem.updateMany({
      where: { id: line.id, tenant_id: tenantId, sales_order_item_id: null },
      data: {
        sales_order_id: line.sales_order_id,
        sales_order_item_id: line.sales_order_item_id,
      },
    });
  }
}

/** Puts back what the replacement changed, from the snapshot taken when it was confirmed. */
export async function undoReplacement(
  tx: Tx,
  tenantId: string,
  replacement: {
    id: string;
    newItemIds: string[];
    /** Units of each old line this replacement took over. */
    replacedUnits: ReadonlyMap<string, Decimal>;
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
  await removeNewOrderLines(tx, tenantId, newItemIds);
  await restoreOldOrderLines(tx, tenantId, replacement.replacedUnits, snapshot);
  if (snapshot.successor) {
    await tx.catalogItem.updateMany({
      where: {
        id: snapshot.successor.itemId,
        tenant_id: tenantId,
        // Only take back what this replacement set, not a later change of the catalog.
        superseded_by_id: snapshot.successor.set,
      },
      data: { superseded_by_id: snapshot.successor.previous },
    });
  }
}
