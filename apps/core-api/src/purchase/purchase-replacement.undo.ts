import { ConflictException } from '@nestjs/common';
import {
  RESET_CORE_INPUTS,
  syncSalesCoreLines,
} from '../sales/helpers/sales-core-lines.js';
import {
  PartsReservationStatus,
  Prisma,
  SalesOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { assertLinesNotBilled } from '../workshop/workshop-billed-line.guard.js';
import { writeSalesOrderTotalFromLines } from '../sales/helpers/sales-order-update.helpers.js';
import { openPickQuantity } from '../sales/sales-order/sales-pick.helpers.js';
import { determineReceivedReservationStatus } from './purchase-receipt.helpers.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';
import type { UndoSnapshot } from './purchase-replacement.snapshot.js';
import {
  restoreCoreLines,
  syncTaskCoreLines,
} from './purchase-replacement.core-lines.js';
import { settleSupplierLines } from './purchase-order-supplier-change.js';

type Tx = Prisma.TransactionClient;

import Decimal = Prisma.Decimal;
import {
  lockOrderRows,
  lockOrdersForStock,
  releaseOrderReservations,
  syncOrderReservations,
} from '../sales/helpers/sales-order-reservation.helpers.js';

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

/** Job lines that still carry the old part: all of their units, or what the replacement left them. */
const keptOldLineIds = (snapshot: UndoSnapshot) =>
  new Set(
    snapshot.workshopLines
      .filter((l) => l.before.catalog_item_id === l.after.catalog_item_id)
      .map((l) => l.id),
  );

/**
 * Per job line of the new part: units reserved on each order line, and units staged or used. Sums, so that a receipt
 * and its reversal (which may split a reservation) leave it as it was, while a pick or a release changes it. Lines
 * that kept the old part are left out: its goods keep arriving, and undo gives their units back as a difference.
 */
export async function reservationState(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<string[]> {
  const keptOld = keptOldLineIds(snapshot);
  const rows = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: {
        in: jobLineIds(snapshot).filter((id) => !keptOld.has(id)),
      },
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
      sales_order.status === SalesOrderStatus.DELIVERED ||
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

/**
 * Reservations the replacement (or a receipt since) made for the new part. One the stock ledger names stays for that
 * history, cancelled and empty, and so does its job line.
 */
async function removeCreated(
  tx: Tx,
  tenantId: string,
  newItemIds: string[],
  snapshot: UndoSnapshot,
): Promise<void> {
  const rows = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      id: { notIn: snapshot.reservations.map((r) => r.id) },
      OR: [
        { purchase_order_item_id: { in: newItemIds } },
        {
          workshop_task_line_item_id: { in: snapshot.createdWorkshopLineIds },
        },
      ],
    },
    select: {
      id: true,
      workshop_task_line_item_id: true,
      _count: { select: { inventory_transactions: true } },
    },
  });
  const named = rows.filter((r) => r._count.inventory_transactions > 0);
  await tx.partsReservation.updateMany({
    where: { tenant_id: tenantId, id: { in: named.map((r) => r.id) } },
    data: {
      quantity: 0,
      status: PartsReservationStatus.CANCELLED,
      detached_at: new Date(),
      purchase_order_item_id: null,
    },
  });
  await tx.partsReservation.deleteMany({
    where: {
      tenant_id: tenantId,
      id: { in: rows.filter((r) => !named.includes(r)).map((r) => r.id) },
    },
  });
  const keptLines = new Set(named.map((r) => r.workshop_task_line_item_id));
  const created = snapshot.createdWorkshopLineIds;
  await tx.workshopTaskLineItem.updateMany({
    where: {
      tenant_id: tenantId,
      id: { in: created.filter((id) => keptLines.has(id)) },
    },
    data: {
      part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
    },
  });
  await tx.workshopTaskLineItem.deleteMany({
    where: {
      tenant_id: tenantId,
      id: { in: created.filter((id) => !keptLines.has(id)) },
    },
  });
}

/** A reservation that stayed with the old part gets its units back on top of what arrived since. */
async function giveUnitsBack(
  tx: Tx,
  tenantId: string,
  { id, before, after }: UndoSnapshot['reservations'][number],
): Promise<void> {
  const row = await tx.partsReservation.findFirstOrThrow({
    where: { id, tenant_id: tenantId },
  });
  const left = row.detached_at ? new Decimal(0) : row.quantity;
  const quantity = left.add(before.quantity).sub(after);
  await tx.partsReservation.updateMany({
    where: { id, tenant_id: tenantId },
    data: {
      quantity,
      status: row.quantity_received.gt(0)
        ? determineReceivedReservationStatus(quantity, row.quantity_received)
        : (before.status as PartsReservationStatus),
      purchase_order_item_id: before.purchase_order_item_id,
      detached_at: before.detached ? new Date() : null,
    },
  });
}

async function restoreReservations(
  tx: Tx,
  tenantId: string,
  snapshot: UndoSnapshot,
): Promise<void> {
  const keptOld = keptOldLineIds(snapshot);
  const current = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: snapshot.reservations.map((r) => r.id) },
    },
    select: { id: true, workshop_task_line_item_id: true },
  });
  for (const stored of snapshot.reservations) {
    const line = current.find((r) => r.id === stored.id);
    if (line && keptOld.has(line.workshop_task_line_item_id)) {
      await giveUnitsBack(tx, tenantId, stored);
      continue;
    }
    const { id, before } = stored;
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
  siteId: string,
): Promise<void> {
  for (const { id, before } of snapshot.workshopLines) {
    await tx.workshopTaskLineItem.updateMany({
      where: { id, tenant_id: tenantId },
      data: before as Prisma.WorkshopTaskLineItemUncheckedUpdateManyInput,
    });
  }
  // All orders and their stock at once, also the articles the lines get back.
  await lockOrdersForStock(
    tx,
    tenantId,
    snapshot.salesOrderIds,
    snapshot.salesLines.flatMap(({ before }) =>
      typeof before.catalog_item_id === 'string' ? before.catalog_item_id : [],
    ),
  );
  for (const id of snapshot.salesOrderIds) {
    await releaseOrderReservations(tx, tenantId, id);
  }
  for (const { id, before } of snapshot.salesLines) {
    await tx.salesOrderItem.updateMany({
      where: { id, tenant_id: tenantId },
      data: { ...RESET_CORE_INPUTS, ...before },
    });
  }
  await tx.salesOrderItem.deleteMany({
    where: { tenant_id: tenantId, id: { in: snapshot.createdSalesLineIds } },
  });
  // From the stored lines: others may have been added or changed since the replacement.
  for (const id of snapshot.salesOrderIds) {
    // AUT-4908: the linked lines follow the restored parts.
    await syncSalesCoreLines(tx, { tenantId, orderId: id });
    await writeSalesOrderTotalFromLines(tx, { id, tenantId });
    await syncOrderReservations(tx, { tenantId, siteId, orderId: id });
  }
  await restoreCoreLines(tx, tenantId, snapshot);
  const tasks = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: snapshot.workshopLines.map((line) => line.id) },
    },
    select: { workshop_task_id: true },
  });
  await syncTaskCoreLines(
    tx,
    tenantId,
    tasks.map((t) => t.workshop_task_id),
  );
  await tx.workshopTask.updateMany({
    where: {
      tenant_id: tenantId,
      id: { in: tasks.map((t) => t.workshop_task_id) },
    },
    data: { line_items_version: { increment: 1 } },
  });
}

/**
 * Removes the new order lines. A line that a (reversed) goods receipt, scanner receipt or putaway line names stays
 * for that history, with quantity 0.
 */
async function removeNewOrderLines(
  tx: Tx,
  tenantId: string,
  newItemIds: string[],
): Promise<void> {
  const args = {
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: { in: newItemIds },
    },
    select: { purchase_order_item_id: true },
  };
  const named = await Promise.all([
    tx.purchaseReceiptLine.findMany(args),
    tx.scannerReceipt.findMany(args),
    tx.putawayLine.findMany(args),
  ]);
  const kept = new Set(named.flat().map((line) => line.purchase_order_item_id));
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
    siteId: string;
    orderId: string;
    newItemIds: string[];
    /** Units of each old line this replacement took over. */
    replacedUnits: ReadonlyMap<string, Decimal>;
    snapshot: UndoSnapshot;
  },
): Promise<void> {
  const { snapshot } = replacement;
  const newItemIds = [...new Set(replacement.newItemIds)];
  // Before the checks: every pick and the handover hold this row, so none can finish in between (AUT-4530).
  await lockOrderRows(tx, tenantId, snapshot.salesOrderIds);
  await assertUntouched(tx, tenantId, newItemIds, snapshot);
  await assertLinesNotBilled(tx, tenantId, jobLineIds(snapshot));
  // First the old reservations move back, then what was made for the new part goes.
  await restoreReservations(tx, tenantId, snapshot);
  await removeCreated(tx, tenantId, newItemIds, snapshot);
  await restoreJobAndCounterLines(tx, tenantId, snapshot, replacement.siteId);
  await tx.purchaseOrderReplacement.deleteMany({
    where: { id: replacement.id, tenant_id: tenantId },
  });
  await removeNewOrderLines(tx, tenantId, newItemIds);
  // AUT-3294: replacement lines were never part of what the supplier got as the order.
  await settleSupplierLines(tx, replacement.orderId, newItemIds);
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
