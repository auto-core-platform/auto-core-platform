import { ConflictException } from '@nestjs/common';
import {
  PartsReservationStatus,
  Prisma,
  TransactionType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { LedgerService } from '../inventory/ledger.service.js';
import {
  lockRequisitionLine,
  lockRequisitionTask,
} from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { recomputeRequisitionStatus } from '../parts-requisition/parts-requisition.helpers.js';

export const WORKSHOP_PART_NOT_ISSUED = 'WORKSHOP_PART_NOT_ISSUED';

/**
 * Takes back the latest issue of a part line (AUT-2708): one counter-booking per consumption row of that issue,
 * linked via `reversal_of_transaction_id` (unique per tenant, so a row is never reversed twice), and the quantity
 * goes from consumed back to staged. Returns the quantity given back; a second call finds nothing left to reverse
 * and answers 409 instead of booking again.
 * Note: it reverses the latest consumption rows of the line whatever their source (also a mechanic's "received").
 */
export async function undoIssuedLineQuantity(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    lineItemId: string;
    taskId: string;
    ledger: LedgerService;
  },
): Promise<Prisma.Decimal> {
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

  await ledger.recordTransactions(
    rows.map((row) => ({
      itemId: row.item_id,
      locationId: row.location_id,
      quantity: row.quantity.negated(),
      type: TransactionType.WORKSHOP_CONSUMPTION,
      referenceId: `WO-UNDO-${lineItemId}-${row.id}`,
      costBasis: row.cost_basis,
      partsReservationId: row.parts_reservation_id,
      reversalOfTransactionId: row.id,
    })),
    tx,
  );

  let total = new Prisma.Decimal(0);
  const requisitionIds = new Set<string>();
  for (const row of rows) {
    const back = row.quantity.negated();
    total = total.add(back);
    const reservation = await tx.partsReservation.update({
      where: { id: row.parts_reservation_id as string },
      data: {
        quantity_consumed: { decrement: back },
        quantity_staged: { increment: back },
        status: PartsReservationStatus.STAGED,
      },
      select: { requisition_line: { select: { requisition_id: true } } },
    });
    if (reservation.requisition_line) {
      requisitionIds.add(reservation.requisition_line.requisition_id);
    }
  }
  for (const requisitionId of requisitionIds) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }
  await tx.workshopTaskLineItem.updateMany({
    where: { tenant_id: tenantId, id: lineItemId },
    data: { part_execution_status: WorkshopPartLineExecutionStatus.STAGED },
  });
  await tx.workshopTask.updateMany({
    where: { id: taskId, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
  return total;
}
