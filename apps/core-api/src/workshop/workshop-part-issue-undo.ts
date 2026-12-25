import { ConflictException } from '@nestjs/common';
import {
  type InventoryTransaction,
  PartsReservationStatus,
  Prisma,
  TransactionType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import {
  lockRequisitionLine,
  lockRequisitionTask,
} from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import {
  isLineQuantityCovered,
  recomputeRequisitionStatus,
  sliceStatusAfterIssueChange,
} from '../parts-requisition/parts-requisition.helpers.js';

import { ensureOrderTote } from './workshop-order-tote.js';
import { returnImportedIssue } from './workshop-part-issue-undo-imported.js';

export const WORKSHOP_PART_NOT_ISSUED = 'WORKSHOP_PART_NOT_ISSUED';

/**
 * Takes back the latest issue of a part line (AUT-2708): one counter-booking per consumption row of that issue,
 * linked via `reversal_of_transaction_id` (unique per tenant, so a row is never reversed twice), and the quantity
 * goes from consumed back to staged. Returns the quantity given back and the line status; a second call finds
 * nothing left to reverse and answers 409 instead of booking again.
 * A part issued before the cutover has no such row: it is received into the given bin once no other issue is open.
 * Note: it reverses the latest consumption rows of the line whatever their source (also a mechanic's "received").
 */
export async function undoIssuedLineQuantity(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    lineItemId: string;
    taskId: string;
    orderId: string;
    ledger: LedgerService;
    valuation: Pick<InventoryValuationService, 'resolveLastEk'>;
    /** Only for a part issued before the cutover: the bin it goes back into. */
    returnLocationId?: string | null;
  },
): Promise<{
  total: Prisma.Decimal;
  /** The bin, when the part went straight back to stock instead of being staged again. */
  returnedTo: string | null;
  lineStatus: WorkshopPartLineExecutionStatus;
}> {
  const { tenantId, siteId, lineItemId, taskId, ledger } = params;
  await lockRequisitionTask(tx, tenantId, taskId);
  await lockRequisitionLine(tx, tenantId, lineItemId);

  const open = await tx.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      type: TransactionType.WORKSHOP_CONSUMPTION,
      quantity: { lt: new Prisma.Decimal(0) },
      reversed_by: { none: {} },
      parts_reservation: { workshop_task_line_item_id: lineItemId },
    },
    orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
  });
  const [latest] = open;
  if (!latest) {
    const returnLocationId = params.returnLocationId ?? null;
    const returned = await returnImportedIssue(tx, {
      ...params,
      returnLocationId,
    });
    if (returned) {
      const lineStatus = await finishUndo(tx, tenantId, taskId, lineItemId);
      return { total: returned, returnedTo: returnLocationId, lineStatus };
    }
    throw new ConflictException({
      code: WORKSHOP_PART_NOT_ISSUED,
      message: 'There is no issue to undo for this line.',
    });
  }
  // All rows of one issue share the transaction timestamp.
  const rows = open.filter(
    (row) =>
      row.createdAt.getTime() === latest.createdAt.getTime() &&
      row.parts_reservation_id !== null,
  );

  // The tote may have been released since the issue and taken by another order (AUT-4436).
  const toteId = await ensureOrderTote(
    tx,
    tenantId,
    siteId,
    params.orderId,
    latest.location_id,
  );
  await ledger.recordTransactions(
    buildUndoBookings(rows, lineItemId, toteId),
    tx,
  );

  let total = new Prisma.Decimal(0);
  const requisitionIds = new Set<string>();
  for (const row of rows) {
    const back = row.quantity.negated();
    total = total.add(back);
    const requisitionId = await restoreIssuedSlice(tx, {
      tenantId,
      reservationId: row.parts_reservation_id as string,
      back,
    });
    if (requisitionId) {
      requisitionIds.add(requisitionId);
    }
  }
  for (const requisitionId of requisitionIds) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }
  const lineStatus = await finishUndo(tx, tenantId, taskId, lineItemId);
  return { total, returnedTo: null, lineStatus };
}

/** Reverses each consumption row where it was booked; stock of a tote the order no longer holds then moves on. */
function buildUndoBookings(
  rows: InventoryTransaction[],
  lineItemId: string,
  toteId: string,
) {
  return rows.flatMap((row) => {
    const back = {
      itemId: row.item_id,
      costBasis: row.cost_basis,
      partsReservationId: row.parts_reservation_id,
    };
    const quantity = row.quantity.negated();
    const reversal = {
      ...back,
      locationId: row.location_id,
      quantity,
      type: TransactionType.WORKSHOP_CONSUMPTION,
      referenceId: `WO-UNDO-${lineItemId}-${row.id}`,
      reversalOfTransactionId: row.id,
    };
    if (row.location_id === toteId) return [reversal];
    const move = { ...back, referenceId: `WO-UNDO-MOVE-${row.id}` };
    return [
      reversal,
      {
        ...move,
        locationId: row.location_id,
        quantity: row.quantity,
        type: TransactionType.TRANSFER_OUT,
      },
      {
        ...move,
        locationId: toteId,
        quantity,
        type: TransactionType.TRANSFER_IN,
      },
    ];
  });
}

async function finishUndo(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  lineItemId: string,
): Promise<WorkshopPartLineExecutionStatus> {
  const lineStatus = await restoreLineStatus(tx, tenantId, lineItemId);
  await tx.workshopTask.updateMany({
    where: { id: taskId, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
  return lineStatus;
}

/** Moves `back` from issued to staged and restores the slice status of before the issue (AUT-4077). */
async function restoreIssuedSlice(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; reservationId: string; back: Prisma.Decimal },
): Promise<string | null> {
  const { tenantId, reservationId, back } = params;
  const slice = await tx.partsReservation.findFirstOrThrow({
    where: { id: reservationId, tenant_id: tenantId },
    select: {
      status: true,
      quantity: true,
      quantity_consumed: true,
      quantity_staged: true,
      quantity_returned: true,
      purchase_order_item_id: true,
      detached_at: true,
      requisition_line: { select: { requisition_id: true } },
    },
  });
  const consumed = slice.quantity_consumed.sub(back);
  const staged = slice.quantity_staged.add(back);
  // A released slice already gave its never staged rest back to stock: it only gets the undone quantity again.
  const quantity =
    slice.status === PartsReservationStatus.CANCELLED
      ? consumed.add(staged).add(slice.quantity_returned)
      : slice.quantity;
  await tx.partsReservation.update({
    where: { id: reservationId, tenant_id: tenantId },
    data: {
      quantity,
      quantity_consumed: consumed,
      quantity_staged: staged,
      status: sliceStatusAfterIssueChange({
        ...slice,
        quantity,
        quantity_consumed: consumed,
        quantity_staged: staged,
      }),
    },
  });
  return slice.requisition_line?.requisition_id ?? null;
}

/** STAGED only when nothing is left to pick; otherwise the line stays in the pick list. */
async function restoreLineStatus(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineItemId: string,
): Promise<WorkshopPartLineExecutionStatus> {
  const line = await tx.workshopTaskLineItem.findFirstOrThrow({
    where: { id: lineItemId, tenant_id: tenantId },
    select: {
      quantity: true,
      parts_reservations: {
        where: { tenant_id: tenantId },
        select: { quantity_consumed: true, quantity_staged: true },
      },
    },
  });
  const status = isLineQuantityCovered(line.quantity, line.parts_reservations)
    ? WorkshopPartLineExecutionStatus.STAGED
    : WorkshopPartLineExecutionStatus.PENDING_PICK;
  await tx.workshopTaskLineItem.updateMany({
    where: { tenant_id: tenantId, id: lineItemId },
    data: { part_execution_status: status },
  });
  return status;
}
