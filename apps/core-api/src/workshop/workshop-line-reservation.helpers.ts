import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { tryReserveLineQuantity } from './workshop-pick-auto-reserve.helpers.js';
import { lockEntityRows } from './workshop-row-locks.helpers.js';

import Decimal = Prisma.Decimal;

export type NewPartLine = {
  id: string;
  type: WorkshopLineItemType;
  catalog_item_id: string | null;
  quantity: Decimal;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
};

/**
 * Reserves free stock at the active site for each catalog part line that was just created and waits for picking,
 * so the line carries an OPEN ON_HAND reservation from the start. All or nothing per line: a line without enough
 * stock stays unreserved (a Fehlmenge) and the pick-time reservation remains the fallback.
 */
export async function reserveNewPartLines(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  tenantId: string,
  siteId: string,
  lines: readonly NewPartLine[],
): Promise<void> {
  for (const line of lines) {
    if (
      line.type !== WorkshopLineItemType.PART ||
      !line.catalog_item_id ||
      line.part_execution_status !==
        WorkshopPartLineExecutionStatus.PENDING_PICK
    ) {
      continue;
    }
    await tryReserveLineQuantity(tx, atp, lockEntityRows, {
      tenantId,
      siteId,
      line,
      quantity: line.quantity,
    });
  }
}

const ACTIVE_ON_HAND = [
  PartsReservationStatus.OPEN,
  PartsReservationStatus.STAGED,
];

async function releaseStockFor(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  tenantId: string,
  siteId: string,
  catalogItemId: string,
  locationId: string | null,
  quantity: Decimal,
): Promise<void> {
  if (!locationId || quantity.lte(0)) {
    return;
  }
  const stock = await tx.inventoryStock.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: catalogItemId,
      location_id: locationId,
    },
    select: { id: true },
  });
  if (!stock) {
    return;
  }
  await lockEntityRows(tx, 'inventory_stocks', tenantId, [stock.id]);
  await atp.releaseOnHand({ stockId: stock.id, quantity }, tx);
}

/**
 * Keeps the ON_HAND reservation of an existing part line in step with an edited quantity. A line without any
 * reservation is left to the pick-time fallback. Growing reserves the delta all or nothing; shrinking gives back the
 * newest open, not yet staged reservations first and never touches quantity that is already staged or consumed.
 */
export async function syncLineReservationQuantity(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  params: {
    tenantId: string;
    siteId: string;
    line: {
      id: string;
      catalog_item_id: string | null;
      quantity: Decimal;
    };
    newQuantity: Decimal;
  },
): Promise<void> {
  const { tenantId, siteId, line, newQuantity } = params;
  if (!line.catalog_item_id) {
    return;
  }
  const reservations = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: line.id,
      kind: PartsReservationKind.ON_HAND,
      status: { in: ACTIVE_ON_HAND },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      quantity: true,
      quantity_received: true,
      status: true,
      location_id: true,
    },
  });
  if (reservations.length === 0) {
    return;
  }
  const reserved = reservations.reduce(
    (sum, reservation) => sum.add(reservation.quantity),
    new Decimal(0),
  );
  const delta = newQuantity.sub(reserved);
  if (delta.gt(0)) {
    await tryReserveLineQuantity(tx, atp, lockEntityRows, {
      tenantId,
      siteId,
      line: { ...line, quantity: newQuantity },
      quantity: delta,
    });
    return;
  }
  let excess = delta.neg();
  for (const reservation of reservations) {
    if (excess.lte(0)) {
      break;
    }
    if (reservation.status !== PartsReservationStatus.OPEN) {
      continue;
    }
    const shrinkable = reservation.quantity.sub(reservation.quantity_received);
    const shrink = Decimal.min(excess, shrinkable);
    if (shrink.lte(0)) {
      continue;
    }
    const remaining = reservation.quantity.sub(shrink);
    const updated = await tx.partsReservation.updateMany({
      where: {
        tenant_id: tenantId,
        id: reservation.id,
        status: PartsReservationStatus.OPEN,
        quantity: reservation.quantity,
      },
      data: remaining.eq(0)
        ? { quantity: 0, status: PartsReservationStatus.CANCELLED }
        : {
            quantity: remaining,
            ...(remaining.lte(reservation.quantity_received)
              ? { status: PartsReservationStatus.STAGED }
              : {}),
          },
    });
    if (updated.count !== 1) {
      continue;
    }
    await releaseStockFor(
      tx,
      atp,
      tenantId,
      siteId,
      line.catalog_item_id,
      reservation.location_id,
      shrink,
    );
    excess = excess.sub(shrink);
  }
}
