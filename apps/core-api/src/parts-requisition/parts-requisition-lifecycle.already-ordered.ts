import { ConflictException } from '@nestjs/common';
import { PartsReservationStatus, Prisma } from '@prisma/client';
import type {
  RequisitionCandidateLine,
  ReservationRow,
} from './parts-requisition-lifecycle.types.js';
import {
  assertLineAllocationFits,
  lineAllocationRoom,
} from './parts-requisition-lifecycle.validation.js';

/** AUT-2784: someone else already ordered a selected shortage line (409, own code). */
export const SHORTAGE_ALREADY_ORDERED = 'SHORTAGE_ALREADY_ORDERED';

export type RequisitionSelection = {
  lineId: string;
  itemNo: string;
  workshopOrderNumber: string;
  lineQuantity: Prisma.Decimal;
  reservations: readonly ReservationRow[];
  quantity: Prisma.Decimal;
};

export function toRequisitionSelection(
  line: RequisitionCandidateLine,
  reservations: readonly ReservationRow[],
  quantity: number,
): RequisitionSelection {
  return {
    lineId: line.id,
    itemNo: line.item_no || line.description,
    workshopOrderNumber: line.workshop_task.workshop_order.order_number,
    lineQuantity: line.quantity,
    reservations,
    quantity: new Prisma.Decimal(quantity),
  };
}

/**
 * Every selection must still fit its workshop line. When one does not because a purchase order
 * already covers it, the refusal names every such part, its job and the purchase order.
 */
export async function assertSelectionsFit(
  tx: Prisma.TransactionClient,
  tenantId: string,
  selections: readonly RequisitionSelection[],
): Promise<void> {
  const overflowing = selections.filter((selection) =>
    selection.quantity.gt(
      lineAllocationRoom(selection.lineQuantity, selection.reservations),
    ),
  );
  if (overflowing.length === 0) {
    return;
  }

  const ordered = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: {
        in: overflowing.map((selection) => selection.lineId),
      },
      status: { not: PartsReservationStatus.CANCELLED },
      purchase_order_item: { is: { tenant_id: tenantId } },
    },
    select: {
      workshop_task_line_item_id: true,
      purchase_order_item: {
        select: {
          purchase_order: { select: { id: true, order_number: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const alreadyOrdered = overflowing.flatMap((selection) => {
    const purchaseOrder = ordered.find(
      (row) => row.workshop_task_line_item_id === selection.lineId,
    )?.purchase_order_item?.purchase_order;
    return purchaseOrder
      ? [
          {
            itemNo: selection.itemNo,
            workshopOrderNumber: selection.workshopOrderNumber,
            purchaseOrderId: purchaseOrder.id,
            orderNumber: purchaseOrder.order_number,
          },
        ]
      : [];
  });
  const [first] = alreadyOrdered;
  if (!first) {
    const [{ lineQuantity, reservations, quantity }] = overflowing;
    assertLineAllocationFits(lineQuantity, reservations, quantity);
    return;
  }

  throw new ConflictException({
    code: SHORTAGE_ALREADY_ORDERED,
    message: `${first.itemNo} for ${first.workshopOrderNumber} is already ordered (${first.orderNumber}).`,
    itemNo: first.itemNo,
    workshopOrderNumber: first.workshopOrderNumber,
    orderNumber: first.orderNumber,
    alreadyOrdered,
  });
}
