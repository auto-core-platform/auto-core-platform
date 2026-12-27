import { PartsReservationStatus, Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import type { AtpService } from '../../inventory/atp.service.js';
import { recomputeRequisitionStatus } from '../../parts-requisition/parts-requisition.helpers.js';
import { shrinkJobSlice, splitJobSliceToStock } from '../purchase-job-slice.js';
import { bumpTaskVersion } from '../purchase-receipt-reversal.helpers.js';

import Decimal = Prisma.Decimal;

type Tx = Prisma.TransactionClient;

/** The slice of an order line that a job still waits for, and how much of it. */
async function waitingSlice(tx: Tx, tenantId: string, orderLineId: string) {
  const slice = await tx.partsReservation.findFirst({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: orderLineId,
      status: {
        in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
      },
      detached_at: null,
    },
    select: {
      id: true,
      quantity: true,
      quantity_received: true,
      workshop_task_line_item: {
        select: { id: true, workshop_task_id: true },
      },
      requisition_line: { select: { requisition_id: true } },
    },
  });
  if (!slice) return null;
  const waiting = slice.quantity.sub(slice.quantity_received);
  return waiting.gt(0) ? { slice, waiting } : null;
}

/**
 * Complained units that will not be delivered again: the job no longer waits for them, so its line shows a
 * shortage that can be picked from stock or ordered again.
 */
export async function dropFromJobSlice(
  tx: Tx,
  tenantId: string,
  orderLineId: string,
  quantity: Prisma.Decimal,
): Promise<void> {
  const found = await waitingSlice(tx, tenantId, orderLineId);
  if (!found) return;
  const { slice, waiting } = found;
  await shrinkJobSlice(tx, tenantId, slice, Decimal.min(quantity, waiting));
  const requisitionId = slice.requisition_line?.requisition_id;
  if (requisitionId) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }
  await bumpTaskVersion(
    tx,
    tenantId,
    slice.workshop_task_line_item.workshop_task_id,
  );
}

/** Complained units accepted after all, now in a bin: they are held there for the job that waits for them. */
export async function holdForJob(
  tx: Tx,
  atp: AtpService,
  scope: { tenantId: string; siteId: string },
  units: {
    orderLineId: string;
    catalogItemId: string;
    locationId: string;
    quantity: Prisma.Decimal;
  },
): Promise<void> {
  const { tenantId, siteId } = scope;
  const found = await waitingSlice(tx, tenantId, units.orderLineId);
  if (!found) return;
  const quantity = Decimal.min(units.quantity, found.waiting);
  await splitJobSliceToStock(tx, {
    tenantId,
    reservation: found.slice,
    quantity,
    locationId: units.locationId,
  });
  const stock = await tx.inventoryStock.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: units.catalogItemId,
      location_id: units.locationId,
    },
    select: { id: true },
  });
  if (!stock) {
    throw new ConflictException('The stock changed. Please try again.');
  }
  await atp.reserveOnHand({ stockId: stock.id, quantity, siteId }, tx);
  await bumpTaskVersion(
    tx,
    tenantId,
    found.slice.workshop_task_line_item.workshop_task_id,
  );
}
