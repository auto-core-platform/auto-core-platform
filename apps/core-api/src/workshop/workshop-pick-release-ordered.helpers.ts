import { NotFoundException } from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import {
  lockRequisitionLine,
  lockRequisitionReservations,
  lockRequisitionTask,
} from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { cancelReservationRecord } from '../parts-requisition/parts-requisition-lifecycle.release.js';
import { recomputeRequisitionStatus } from '../parts-requisition/parts-requisition.helpers.js';

import Decimal = Prisma.Decimal;

/**
 * "Aus Lager nehmen" (AUT-2762): detaches the not yet received requisition/purchase-order reservations of a part
 * line from the order. The line keeps its quantity and stays to be picked; the detached purchase-order quantity
 * goes to free stock on receipt. Returns the released quantity (0 when nothing was bound).
 */
export async function releaseOrderedLineReservations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
  lineId: string,
): Promise<Decimal> {
  const line = await tx.workshopTaskLineItem.findFirst({
    where: {
      id: lineId,
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      workshop_task: {
        tenant_id: tenantId,
        workshop_order: { id: orderId, tenant_id: tenantId, site_id: siteId },
      },
    },
    select: { id: true, workshop_task_id: true },
  });
  if (!line) {
    throw new NotFoundException(`Workshop part line ${lineId} not found`);
  }
  await lockRequisitionTask(tx, tenantId, line.workshop_task_id);
  await lockRequisitionLine(tx, tenantId, line.id);
  const candidates = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: line.id,
      kind: PartsReservationKind.REQUISITION,
      status: {
        in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
      },
    },
    select: { id: true },
  });
  await lockRequisitionReservations(
    tx,
    tenantId,
    candidates.map((candidate) => candidate.id),
  );
  // Read again under the lock: a receipt or release may have changed a slice in between.
  const reservations = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: candidates.map((candidate) => candidate.id) },
      status: {
        in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
      },
      quantity_staged: 0,
    },
    include: { requisition_line: { select: { requisition_id: true } } },
  });
  let released = new Decimal(0);
  const requisitionIds = new Set<string>();
  for (const reservation of reservations) {
    const open = reservation.quantity
      .sub(reservation.quantity_received)
      .sub(reservation.quantity_consumed)
      .sub(reservation.quantity_returned);
    if (reservation.quantity_received.gt(0) || open.lte(0)) {
      // Already (partly) received: the goods are in stock and the slice stays bound.
      continue;
    }
    await cancelReservationRecord(tx, tenantId, reservation, new Decimal(0));
    released = released.add(open);
    if (reservation.requisition_line?.requisition_id) {
      requisitionIds.add(reservation.requisition_line.requisition_id);
    }
  }
  for (const requisitionId of requisitionIds) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }
  return released;
}
