import { UnprocessableEntityException } from '@nestjs/common';
import {
  LocationType,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
} from '@prisma/client';
import { findLineReservations } from '../parts-requisition/parts-requisition-lifecycle.queries.js';
import { assertLineAllocationFits } from '../parts-requisition/parts-requisition-lifecycle.validation.js';
import type { AtpService } from '../inventory/atp.service.js';
import type {
  LockRowsFn,
  PickLine,
  RequestedPick,
  ReservationSlice,
} from './workshop-pick-allocation.helpers.js';

import Decimal = Prisma.Decimal;

type StockCandidate = {
  id: string;
  location_id: string;
  quantity_on_hand: Decimal;
  quantity_reserved: Decimal;
};

/** Quantity of the OPEN reservations that is not yet staged to a tote. */
function openUnstaged(reservations: readonly ReservationSlice[]): Decimal {
  return reservations
    .filter((reservation) => reservation.status === PartsReservationStatus.OPEN)
    .reduce(
      (sum, reservation) =>
        sum.add(reservation.quantity.sub(reservation.quantity_received)),
      new Decimal(0),
    );
}

/** Stocks with free ATP at bins of the active site; the article's default bin first, then the largest free quantity. */
async function findReservableStocks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  catalogItemId: string,
): Promise<Array<StockCandidate & { available: Decimal }>> {
  const [stocks, defaults] = await Promise.all([
    tx.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: catalogItemId,
        location: {
          tenant_id: tenantId,
          site_id: siteId,
          deletedAt: null,
          type: LocationType.bin,
        },
      },
      select: {
        id: true,
        location_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
      },
    }),
    tx.catalogItemDefaultLocation.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: catalogItemId,
      },
      select: { location_id: true },
    }),
  ]);
  const defaultIds = new Set(defaults.map((entry) => entry.location_id));
  return stocks
    .map((stock) => ({
      ...stock,
      available: stock.quantity_on_hand.sub(stock.quantity_reserved),
    }))
    .filter((stock) => stock.available.gt(0))
    .sort((a, b) => {
      const byDefault =
        Number(defaultIds.has(b.location_id)) -
        Number(defaultIds.has(a.location_id));
      return byDefault !== 0 ? byDefault : b.available.cmp(a.available);
    });
}

function shortageError(
  line: PickLine,
  missing: Decimal,
  available: Decimal,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'PICK_STOCK_SHORTAGE',
    message: `Shortage for line ${line.id}: ${missing.toString()} more needed than available in stock (${available.toString()} available).`,
    missing: missing.toString(),
    available: available.toString(),
  });
}

async function reserveForLine(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
  tenantId: string,
  siteId: string,
  line: PickLine,
  missing: Decimal,
): Promise<ReservationSlice[]> {
  const catalogItemId = line.catalog_item_id as string;
  // Lock first, then read: the free quantity must not change between the read and the guarded reserve.
  const candidates = await findReservableStocks(
    tx,
    tenantId,
    siteId,
    catalogItemId,
  );
  await lockRows(
    tx,
    'inventory_stocks',
    tenantId,
    candidates.map((stock) => stock.id),
  );
  const stocks = await findReservableStocks(
    tx,
    tenantId,
    siteId,
    catalogItemId,
  );
  const totalAvailable = stocks.reduce(
    (sum, stock) => sum.add(stock.available),
    new Decimal(0),
  );
  if (totalAvailable.lt(missing)) {
    throw shortageError(line, missing.sub(totalAvailable), totalAvailable);
  }
  const created: ReservationSlice[] = [];
  let remaining = missing;
  for (const stock of stocks) {
    if (remaining.lte(0)) {
      break;
    }
    const quantity = Decimal.min(remaining, stock.available);
    await atp.reserveOnHand({ stockId: stock.id, quantity }, tx);
    const reservation = await tx.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: line.id,
        quantity,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: stock.location_id,
      },
    });
    created.push(reservation);
    remaining = remaining.sub(quantity);
  }
  return created;
}

/**
 * Reserves stock for the part of a pick that no OPEN ON_HAND reservation covers yet, so picking works without a
 * separate reservation step. Runs with the lines and reservations locked. Throws 422 naming the shortage when the
 * site holds too little free stock. Lines that are not catalog-backed are left to the pick validation.
 */
export async function reserveMissingPickQuantities(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
  tenantId: string,
  siteId: string,
  lines: ReadonlyMap<string, PickLine>,
  reservationsByLine: Map<string, ReservationSlice[]>,
  picks: ReadonlyMap<string, RequestedPick>,
): Promise<void> {
  for (const pick of picks.values()) {
    const line = lines.get(pick.workshopTaskLineItemId);
    if (!line?.catalog_item_id) {
      continue;
    }
    const existing = reservationsByLine.get(line.id) ?? [];
    const missing = pick.quantity.sub(openUnstaged(existing));
    if (missing.lte(0)) {
      continue;
    }
    // Counts consumed quantity and active reservations of every kind, like the manual reserve path.
    assertLineAllocationFits(
      line.quantity,
      await findLineReservations(tx, tenantId, line.id),
      missing,
    );
    const created = await reserveForLine(
      tx,
      atp,
      lockRows,
      tenantId,
      siteId,
      line,
      missing,
    );
    reservationsByLine.set(line.id, [...existing, ...created]);
  }
}

export type PickAvailabilityLine = {
  workshopTaskLineItemId: string;
  remaining: string;
  shortage: string;
};

/**
 * Read-only Fehlmenge per catalog part line still waiting to be picked: what neither an open reservation nor free
 * stock at the active site's bins covers. Mirrors what `reserveMissingPickQuantities` would do at pick time.
 */
export async function calculatePickAvailability(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
): Promise<PickAvailabilityLine[]> {
  const lines = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      catalog_item_id: { not: null },
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      workshop_task: { tenant_id: tenantId, workshop_order_id: orderId },
    },
    select: {
      id: true,
      catalog_item_id: true,
      quantity: true,
      parts_reservations: {
        where: {
          tenant_id: tenantId,
          kind: PartsReservationKind.ON_HAND,
          status: {
            in: [PartsReservationStatus.OPEN, PartsReservationStatus.STAGED],
          },
        },
        select: { quantity: true, quantity_received: true, status: true },
      },
    },
    orderBy: { id: 'asc' },
  });
  const freeByItem = new Map<string, Decimal>();
  const result: PickAvailabilityLine[] = [];
  for (const line of lines) {
    const catalogItemId = line.catalog_item_id as string;
    if (!freeByItem.has(catalogItemId)) {
      const stocks = await findReservableStocks(
        tx,
        tenantId,
        siteId,
        catalogItemId,
      );
      freeByItem.set(
        catalogItemId,
        stocks.reduce((sum, stock) => sum.add(stock.available), new Decimal(0)),
      );
    }
    const received = line.parts_reservations.reduce(
      (sum, reservation) => sum.add(reservation.quantity_received),
      new Decimal(0),
    );
    const remaining = Decimal.max(line.quantity.sub(received), new Decimal(0));
    const covered = line.parts_reservations
      .filter(
        (reservation) => reservation.status === PartsReservationStatus.OPEN,
      )
      .reduce(
        (sum, reservation) =>
          sum.add(reservation.quantity.sub(reservation.quantity_received)),
        new Decimal(0),
      );
    const free = freeByItem.get(catalogItemId) as Decimal;
    // Free stock is shared by every line of the same article on the order.
    const fromStock = Decimal.min(Decimal.max(remaining.sub(covered), 0), free);
    freeByItem.set(catalogItemId, free.sub(fromStock));
    const shortage = Decimal.max(remaining.sub(covered).sub(fromStock), 0);
    result.push({
      workshopTaskLineItemId: line.id,
      remaining: remaining.toString(),
      shortage: shortage.toString(),
    });
  }
  return result;
}
