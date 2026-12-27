import { LocationType, Prisma } from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { transferError } from './stock-transfer-errors.js';
import { lockStockRows } from './stock-transfer-line-validation.helpers.js';

import Decimal = Prisma.Decimal;

/** AUT-3548: how long an approval holds stock that is not shipped. */
export const STOCK_TRANSFER_RESERVATION_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReservationDemand {
  catalogItemId: string;
  sku: string;
  quantity: Decimal;
  /** The line's fixed source bin; reserved first, shipping must use it. */
  presetLocationId: string | null;
}

interface BinStock {
  id: string;
  locationId: string;
  free: Decimal;
}

interface ReservationScope {
  tenantId: string;
  siteId: string;
  transferId: string;
}

/**
 * Holds the approved quantities in the source site's bins (`quantity_reserved`,
 * so sales and workshop cannot take them). A shortage nobody else causes is
 * allowed as before and reserves what is there; a shortage caused by another
 * transfer's reservation refuses the approval and names that transfer.
 * Callers hold the site locks, so two approvals cannot pass at the same time.
 */
export async function reserveForTransfer(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  scope: ReservationScope,
  demands: ReservationDemand[],
  {
    now = new Date(),
    refuseHeldElsewhere = true,
  }: { now?: Date; refuseHeldElsewhere?: boolean } = {},
): Promise<void> {
  const wanted = demands.filter((demand) => demand.quantity.gt(0));
  if (wanted.length === 0) {
    return;
  }
  const { tenantId, siteId, transferId } = scope;
  // Expired holds must not block this approval while the hourly job has not run yet.
  await releaseReservations(tx, atp, {
    tenant_id: tenantId,
    site_id: siteId,
    expires_at: { lte: now },
  });
  const binsByItem = await loadFreeBins(
    tx,
    tenantId,
    siteId,
    wanted.map((demand) => demand.catalogItemId),
  );
  if (refuseHeldElsewhere) {
    await assertNotHeldElsewhere(tx, scope, wanted, binsByItem);
  }

  const expiresAt = new Date(
    now.getTime() + STOCK_TRANSFER_RESERVATION_DAYS * DAY_MS,
  );
  const holds = allocate(wanted, binsByItem);
  if (holds.length === 0) {
    return;
  }
  await atp.changeReservedMany(
    'reserve',
    sumByStock(holds.map((hold) => [hold.stockId, hold.quantity])),
    siteId,
    tx,
  );
  await tx.stockTransferReservation.createMany({
    data: holds.map((hold) => ({
      tenant_id: tenantId,
      transfer_id: transferId,
      site_id: siteId,
      catalog_item_id: hold.catalogItemId,
      location_id: hold.locationId,
      quantity: hold.quantity,
      expires_at: expiresAt,
    })),
  });
}

/** Splits every demand over the bins: the preset bin first, then the fullest. */
function allocate(
  demands: ReservationDemand[],
  binsByItem: Map<string, BinStock[]>,
) {
  const holds: Array<{
    stockId: string;
    catalogItemId: string;
    locationId: string;
    quantity: Decimal;
  }> = [];
  for (const demand of demands) {
    const bins = binsByItem.get(demand.catalogItemId) ?? [];
    let open = demand.quantity;
    for (const bin of presetFirst(bins, demand.presetLocationId)) {
      const take = Decimal.min(open, bin.free);
      if (take.lte(0)) {
        continue;
      }
      holds.push({
        stockId: bin.id,
        catalogItemId: demand.catalogItemId,
        locationId: bin.locationId,
        quantity: take,
      });
      bin.free = bin.free.minus(take);
      open = open.minus(take);
    }
  }
  return holds;
}

function sumByStock(entries: Array<[string, Decimal]>) {
  const byStock = new Map<string, Decimal>();
  for (const [stockId, quantity] of entries) {
    byStock.set(
      stockId,
      (byStock.get(stockId) ?? new Decimal(0)).add(quantity),
    );
  }
  return [...byStock].map(([stockId, quantity]) => ({ stockId, quantity }));
}

/**
 * Releases the matching open reservations. One update claims them (`released_at:
 * null`), so each gives its stock back exactly once when ship, cancel and expiry
 * race.
 */
export async function releaseReservations(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  where: Prisma.StockTransferReservationWhereInput & { tenant_id: string },
): Promise<void> {
  const released = await tx.stockTransferReservation.updateManyAndReturn({
    where: { ...where, released_at: null },
    data: { released_at: new Date() },
    select: {
      site_id: true,
      catalog_item_id: true,
      location_id: true,
      quantity: true,
    },
  });
  if (released.length === 0) {
    return;
  }
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: where.tenant_id,
      OR: released.map((row) => ({
        site_id: row.site_id,
        catalog_item_id: row.catalog_item_id,
        location_id: row.location_id,
      })),
    },
    select: {
      id: true,
      site_id: true,
      catalog_item_id: true,
      location_id: true,
    },
  });
  const keyOf = (row: {
    site_id: string;
    catalog_item_id: string;
    location_id: string;
  }) => `${row.site_id}:${row.catalog_item_id}:${row.location_id}`;
  await lockStockRows(
    tx,
    where.tenant_id,
    stocks.map((stock) => stock.id).sort(),
  );
  const stockIds = new Map(stocks.map((stock) => [keyOf(stock), stock.id]));
  for (const siteId of new Set(released.map((row) => row.site_id))) {
    await atp.changeReservedMany(
      'release',
      sumByStock(
        released
          .filter((row) => row.site_id === siteId)
          .map((row) => [stockIds.get(keyOf(row))!, row.quantity]),
      ),
      siteId,
      tx,
    );
  }
}

/** Active bins of the site with free stock, the fullest first. */
async function loadFreeBins(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  itemIds: string[],
): Promise<Map<string, BinStock[]>> {
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: [...new Set(itemIds)] },
      location: { type: LocationType.bin, deletedAt: null },
    },
    select: { id: true },
  });
  // Locked, so sales and workshop cannot take the free quantity before it is reserved.
  const locked = await lockStockRows(
    tx,
    tenantId,
    stocks.map((stock) => stock.id).sort(),
  );
  const byItem = new Map<string, BinStock[]>();
  for (const stock of locked) {
    const bins = byItem.get(stock.catalog_item_id) ?? [];
    bins.push({
      id: stock.id,
      locationId: stock.location_id,
      free: Decimal.max(
        new Decimal(stock.quantity_on_hand).minus(stock.quantity_reserved),
        0,
      ),
    });
    byItem.set(stock.catalog_item_id, bins);
  }
  for (const bins of byItem.values()) {
    bins.sort((a, b) => b.free.comparedTo(a.free));
  }
  return byItem;
}

function presetFirst(bins: BinStock[], presetId: string | null): BinStock[] {
  return [
    ...bins.filter((bin) => bin.locationId === presetId),
    ...bins.filter((bin) => bin.locationId !== presetId),
  ];
}

async function assertNotHeldElsewhere(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, transferId }: ReservationScope,
  demands: ReservationDemand[],
  binsByItem: Map<string, BinStock[]>,
): Promise<void> {
  const itemIds = [...new Set(demands.map((demand) => demand.catalogItemId))];
  const others = await tx.stockTransferReservation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: itemIds },
      transfer_id: { not: transferId },
      released_at: null,
    },
    select: {
      catalog_item_id: true,
      location_id: true,
      transfer: { select: { transfer_number: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  for (const itemId of itemIds) {
    const held = others.filter((row) => row.catalog_item_id === itemId);
    if (held.length === 0) {
      continue;
    }
    const ofItem = demands.filter((demand) => demand.catalogItemId === itemId);
    const bins = binsByItem.get(itemId) ?? [];
    const free = bins.reduce((sum, bin) => sum.add(bin.free), new Decimal(0));
    const requested = ofItem.reduce(
      (sum, demand) => sum.add(demand.quantity),
      new Decimal(0),
    );
    const presetTaken = ofItem.some(({ presetLocationId }) => {
      const preset = bins.find((bin) => bin.locationId === presetLocationId);
      return (
        preset?.free.lte(0) &&
        held.some((row) => row.location_id === presetLocationId)
      );
    });
    if (free.gte(requested) && !presetTaken) {
      continue;
    }
    throw transferError(
      'STOCK_TRANSFER_RESERVED_ELSEWHERE',
      'The stock is reserved for another transfer.',
      {
        sku: ofItem[0].sku,
        transferNumber: [
          ...new Set(held.map((row) => row.transfer.transfer_number)),
        ].join(', '),
        available: free.toString(),
        requested: requested.toString(),
      },
    );
  }
}
