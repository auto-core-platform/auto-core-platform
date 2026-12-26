import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  type Prisma,
} from '@prisma/client';
import type { AtpService } from '../../inventory/atp.service.js';
import { fetchShortages } from '../../parts-requisition/parts-requisition-lifecycle.shortages.js';
import type {
  CancellationLineRow,
  CancellationScope,
} from './part-cancellation.loader.js';
import { openQuantity, wasSent } from './part-cancellation.rules.js';

export const REASSIGN_NOT_POSSIBLE = {
  code: 'PART_CANCELLATION_REASSIGN_NOT_POSSIBLE',
  message: 'That job cannot take this part.',
} as const;

/** Hands the supplier line over to a job that still misses the article; it then waits for the delivery. */
export async function reassignToJob(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  scope: CancellationScope,
  line: CancellationLineRow,
  workshopTaskLineItemId: string,
): Promise<void> {
  const { tenantId, siteId } = scope;
  const target = await tx.workshopTaskLineItem.findFirst({
    where: {
      id: workshopTaskLineItemId,
      tenant_id: tenantId,
      workshop_task: { workshop_order: { site_id: siteId } },
    },
    select: { workshop_task: { select: { workshop_order_id: true } } },
  });
  if (!target) throw new NotFoundException('Job line not found');
  const { data } = await fetchShortages(
    tx,
    tenantId,
    siteId,
    { workshopOrderId: target.workshop_task.workshop_order_id },
    atp,
  );
  const waiting = data.find(
    (shortage) =>
      shortage.workshopTaskLineItemId === workshopTaskLineItemId &&
      shortage.catalogItemId === line.catalog_item_id,
  );
  const quantity = openQuantity(line);
  // A partly received line would mix the receipts of two jobs.
  if (
    !waiting ||
    line.quantity_received.gt(0) ||
    quantity.gt(waiting.shortageQuantity)
  ) {
    throw new ConflictException(REASSIGN_NOT_POSSIBLE);
  }
  if (line.parts_reservation) {
    await tx.partsReservation.updateMany({
      where: { id: line.parts_reservation.id, tenant_id: tenantId },
      data: { purchase_order_item_id: null },
    });
  }
  await tx.partsReservation.create({
    data: {
      tenant_id: tenantId,
      workshop_task_line_item_id: workshopTaskLineItemId,
      quantity,
      kind: PartsReservationKind.REQUISITION,
      status: wasSent(line.purchase_order)
        ? PartsReservationStatus.ORDERED
        : PartsReservationStatus.OPEN,
      purchase_order_item_id: line.id,
    },
  });
}
