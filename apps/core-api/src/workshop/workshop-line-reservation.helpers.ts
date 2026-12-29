import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import {
  getRemainingCommitment,
  isActiveSlice,
  sliceStatusAfterIssueChange,
} from '../parts-requisition/parts-requisition.helpers.js';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import { findLineReservations } from '../parts-requisition/parts-requisition-lifecycle.queries.js';
import { tryReserveLineQuantity } from './workshop-pick-auto-reserve.helpers.js';
import type { LockRowsFn } from './workshop-pick-allocation.helpers.js';

import Decimal = Prisma.Decimal;

export type NewPartLine = {
  id: string;
  type: WorkshopLineItemType;
  catalog_item_id: string | null;
  quantity: Decimal;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
};

/**
 * AUT-4057: a piece article takes whole quantities only, also when there is no stock to reserve (the stock
 * check alone would then never run).
 */
async function assertWholeLineQuantity(
  tx: Prisma.TransactionClient,
  tenantId: string,
  catalogItemId: string,
  quantity: Decimal,
): Promise<void> {
  if (quantity.isInteger()) return;
  const item = await tx.catalogItem.findFirst({
    where: { id: catalogItemId, tenant_id: tenantId },
    select: { unit: true },
  });
  assertStockQuantityValid({ unit: item?.unit, quantity });
}

/**
 * Reserves free stock at the active site for each catalog part line that was just created and waits for picking,
 * so the line carries an OPEN ON_HAND reservation from the start. Partial per line: only the free stock is
 * reserved, the rest stays a Fehlmenge.
 */
export async function reserveNewPartLines(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
  tenantId: string,
  siteId: string,
  lines: readonly NewPartLine[],
): Promise<void> {
  for (const line of lines) {
    if (line.type !== WorkshopLineItemType.PART || !line.catalog_item_id) {
      continue;
    }
    await assertWholeLineQuantity(
      tx,
      tenantId,
      line.catalog_item_id,
      line.quantity,
    );
    if (
      line.part_execution_status !==
      WorkshopPartLineExecutionStatus.PENDING_PICK
    ) {
      continue;
    }
    await tryReserveLineQuantity(tx, atp, lockRows, {
      tenantId,
      siteId,
      line,
      quantity: line.quantity,
    });
  }
}

const ACTIVE_ON_HAND: readonly PartsReservationStatus[] = [
  PartsReservationStatus.OPEN,
  PartsReservationStatus.STAGED,
];

async function releaseStockFor(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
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
  await lockRows(tx, 'inventory_stocks', tenantId, [stock.id]);
  await atp.releaseOnHand({ stockId: stock.id, quantity }, tx);
}

type ShrinkableReservation = {
  id: string;
  quantity: Decimal;
  quantity_received?: Decimal;
  quantity_consumed: Decimal;
  quantity_staged: Decimal;
  quantity_returned: Decimal;
  status: PartsReservationStatus;
  location_id?: string | null;
};

/** Gives back up to `excess` of one OPEN reservation's unstaged quantity; returns what was released. */
export async function shrinkOpenReservation(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
  params: {
    tenantId: string;
    siteId: string;
    catalogItemId: string;
    reservation: ShrinkableReservation;
    excess: Decimal;
  },
): Promise<Decimal> {
  const { tenantId, siteId, catalogItemId, reservation, excess } = params;
  const zero = new Decimal(0);
  if (reservation.status !== PartsReservationStatus.OPEN) {
    return zero;
  }
  const shrink = Decimal.min(
    excess,
    reservation.quantity.sub(reservation.quantity_received ?? 0),
  );
  if (shrink.lte(0)) {
    return zero;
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
          // Nothing left to stage: STAGED with stock in the tote, else the slice is finished (AUT-4077).
          ...(remaining.lte(reservation.quantity_received ?? 0)
            ? {
                status: sliceStatusAfterIssueChange({
                  ...reservation,
                  quantity: remaining,
                }),
              }
            : {}),
        },
  });
  if (updated.count !== 1) {
    return zero;
  }
  await releaseStockFor(
    tx,
    atp,
    lockRows,
    tenantId,
    siteId,
    catalogItemId,
    reservation.location_id ?? null,
    shrink,
  );
  return shrink;
}

/**
 * Keeps the ON_HAND reservation of an existing part line in step with an edited quantity. A line without any
 * reservation that still waits for picking is reserved like a new line. Growing reserves the delta up to the free
 * stock (partial); shrinking gives back the newest open, not yet staged reservations first and never touches
 * quantity that is already staged or consumed.
 */
export async function syncLineReservationQuantity(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
  params: {
    tenantId: string;
    siteId: string;
    line: {
      id: string;
      catalog_item_id: string | null;
      quantity: Decimal;
      part_execution_status: WorkshopPartLineExecutionStatus | null;
    };
    newQuantity: Decimal;
  },
): Promise<void> {
  const { tenantId, siteId, line, newQuantity } = params;
  if (!line.catalog_item_id) {
    return;
  }
  await assertWholeLineQuantity(
    tx,
    tenantId,
    line.catalog_item_id,
    newQuantity,
  );
  const all = await findLineReservations(tx, tenantId, line.id);
  const onHand = all.filter(
    (reservation) =>
      reservation.kind === PartsReservationKind.ON_HAND &&
      ACTIVE_ON_HAND.includes(reservation.status),
  );
  if (
    onHand.length === 0 &&
    line.part_execution_status !== WorkshopPartLineExecutionStatus.PENDING_PICK
  ) {
    return;
  }
  // Same basis as assertLineAllocationFits: consumed plus the active commitment of every kind (also requisitions).
  const committed = all.reduce(
    (sum, reservation) =>
      sum
        .add(reservation.quantity_consumed)
        .add(
          isActiveSlice(reservation)
            ? getRemainingCommitment(reservation)
            : new Decimal(0),
        ),
    new Decimal(0),
  );
  const delta = newQuantity.sub(committed);
  if (delta.gt(0)) {
    await tryReserveLineQuantity(tx, atp, lockRows, {
      tenantId,
      siteId,
      line: { ...line, quantity: newQuantity },
      quantity: delta,
    });
    return;
  }
  const reservations = [...onHand].sort(
    (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
  );
  let excess = delta.neg();
  for (const reservation of reservations) {
    if (excess.lte(0)) {
      break;
    }
    excess = excess.sub(
      await shrinkOpenReservation(tx, atp, lockRows, {
        tenantId,
        siteId,
        catalogItemId: line.catalog_item_id,
        reservation,
        excess,
      }),
    );
  }
}
