import { LocationType, PartsReservationStatus, Prisma } from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { findLineReservations } from '../parts-requisition/parts-requisition-lifecycle.queries.js';
import { lineAllocationRoom } from '../parts-requisition/parts-requisition-lifecycle.validation.js';
import type {
  LockRowsFn,
  PickLine,
  RequestedPick,
  ReservationSlice,
} from './workshop-pick-allocation.helpers.js';
import { allocateReservations } from './workshop-pick-auto-reserve.helpers.js';
import {
  pickInsufficientStockError,
  pickQuantityExceedsLineError,
  pickSourceLocationUnavailableError,
} from './workshop-pick-errors.js';
import { shrinkOpenReservation } from './workshop-line-reservation.helpers.js';

import Decimal = Prisma.Decimal;

type Scope = {
  tx: Prisma.TransactionClient;
  atp: AtpService;
  lockRows: LockRowsFn;
  tenantId: string;
  siteId: string;
};

type BinnedLine = PickLine & { catalog_item_id: string };

const unstaged = (reservation: ReservationSlice): Decimal =>
  reservation.status === PartsReservationStatus.OPEN
    ? reservation.quantity.sub(reservation.quantity_received)
    : new Decimal(0);

async function assertSiteBins(
  { tx, tenantId, siteId }: Scope,
  binIds: string[],
): Promise<void> {
  const bins = await tx.storageLocation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      id: { in: binIds },
      deletedAt: null,
      type: LocationType.bin,
    },
    select: { id: true },
  });
  const known = new Set(bins.map((bin) => bin.id));
  const unknown = binIds.find((id) => !known.has(id));
  if (unknown) {
    throw pickSourceLocationUnavailableError(unknown);
  }
}

/** Locks all stock rows of the article at the site (sorted), then reads them. */
async function lockArticleStocks(
  { tx, lockRows, tenantId, siteId }: Scope,
  catalogItemId: string,
) {
  const query = {
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: catalogItemId,
    },
    select: {
      id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  };
  const rows = await tx.inventoryStock.findMany(query);
  await lockRows(
    tx,
    'inventory_stocks',
    tenantId,
    rows.map((row) => row.id),
  );
  return tx.inventoryStock.findMany(query);
}

/** What each named bin lacks in the line's open reservations; throws when the bin's free stock cannot cover it. */
function findDeficits(
  line: BinnedLine,
  bins: ReadonlyMap<string, Decimal>,
  reservations: readonly ReservationSlice[],
  stocks: Awaited<ReturnType<typeof lockArticleStocks>>,
) {
  return [...bins].flatMap(([locationId, quantity]) => {
    const held = reservations
      .filter((reservation) => reservation.location_id === locationId)
      .reduce((sum, r) => sum.add(unstaged(r)), new Decimal(0));
    const deficit = quantity.sub(held);
    if (deficit.lte(0)) return [];
    const stock = stocks.find((row) => row.location_id === locationId);
    const free = stock
      ? stock.quantity_on_hand.sub(stock.quantity_reserved)
      : new Decimal(0);
    if (!stock || free.lt(deficit)) {
      throw pickInsufficientStockError({
        itemId: line.catalog_item_id,
        locationId,
        itemNo: line.item_no,
        requested: quantity.toString(),
        available: held.add(Decimal.max(free, 0)).toString(),
      });
    }
    return [{ stock: { ...stock, available: free }, deficit }];
  });
}

/** Gives back `excess` of the reserved quantity no named bin needs, newest first; returns what is left over. */
async function releaseOtherBins(
  scope: Scope,
  line: BinnedLine,
  bins: ReadonlyMap<string, Decimal>,
  reservations: ReservationSlice[],
  excess: Decimal,
): Promise<Decimal> {
  const keep = new Map(bins);
  let remaining = excess;
  // Oldest first: the pick takes a named bin's oldest reservations, so those are the ones to keep.
  const spare = reservations.map((reservation) => {
    const bin = reservation.location_id ?? '';
    const kept = Decimal.min(keep.get(bin) ?? 0, unstaged(reservation));
    if (kept.gt(0)) keep.set(bin, (keep.get(bin) as Decimal).sub(kept));
    return { reservation, quantity: unstaged(reservation).sub(kept) };
  });
  for (const { reservation, quantity } of spare.reverse()) {
    const wanted = Decimal.min(remaining, quantity);
    if (wanted.lte(0)) continue;
    const released = await shrinkOpenReservation(
      scope.tx,
      scope.atp,
      scope.lockRows,
      {
        tenantId: scope.tenantId,
        siteId: scope.siteId,
        catalogItemId: line.catalog_item_id,
        reservation,
        excess: wanted,
      },
    );
    reservation.quantity = reservation.quantity.sub(released);
    remaining = remaining.sub(released);
  }
  return remaining;
}

async function bindLine(
  scope: Scope,
  line: BinnedLine,
  pick: RequestedPick,
  bins: ReadonlyMap<string, Decimal>,
  reservations: ReservationSlice[],
): Promise<ReservationSlice[]> {
  await assertSiteBins(scope, [...bins.keys()]);
  const stocks = await lockArticleStocks(scope, line.catalog_item_id);
  const deficits = findDeficits(line, bins, reservations, stocks);
  if (deficits.length === 0) return reservations;
  const needed = deficits.reduce(
    (sum, entry) => sum.add(entry.deficit),
    new Decimal(0),
  );
  const room = lineAllocationRoom(
    line.quantity,
    await findLineReservations(scope.tx, scope.tenantId, line.id),
  );
  if (needed.gt(room)) {
    const left = await releaseOtherBins(
      scope,
      line,
      bins,
      reservations,
      needed.sub(room),
    );
    if (left.gt(0)) {
      throw pickQuantityExceedsLineError({
        lineId: line.id,
        itemNo: line.item_no,
        requested: pick.quantity.toString(),
        open: pick.quantity.sub(left).toString(),
      });
    }
  }
  const created: ReservationSlice[] = [];
  for (const { stock, deficit } of deficits) {
    created.push(
      ...(await allocateReservations(
        scope.tx,
        scope.atp,
        scope.tenantId,
        scope.siteId,
        line.id,
        [stock],
        deficit,
      )),
    );
  }
  return [...reservations, ...created];
}

/**
 * AUT-4086: makes the open reservations of a line match the bins the pick names, moving reserved quantity from
 * other bins when the line is already fully reserved. Runs with the lines and reservations locked. A pick without
 * named bins is left alone.
 */
export async function bindReservationsToSourceBins(
  scope: Scope,
  lines: ReadonlyMap<string, PickLine>,
  reservationsByLine: Map<string, ReservationSlice[]>,
  picks: ReadonlyMap<string, RequestedPick>,
): Promise<void> {
  for (const pick of picks.values()) {
    const line = lines.get(pick.workshopTaskLineItemId);
    if (!pick.bins || !line?.catalog_item_id) continue;
    reservationsByLine.set(
      line.id,
      await bindLine(
        scope,
        line as BinnedLine,
        pick,
        pick.bins,
        reservationsByLine.get(line.id) ?? [],
      ),
    );
  }
}
