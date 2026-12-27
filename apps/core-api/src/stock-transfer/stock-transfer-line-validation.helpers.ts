import { LocationType, Prisma } from '@prisma/client';
import { locationInactive } from '../inventory/location-hierarchy.helpers.js';

import { loadLocationCodes, transferError } from './stock-transfer-errors.js';

import Decimal = Prisma.Decimal;

export function assertUniqueLineIds(ids: string[]): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      throw transferError(
        'STOCK_TRANSFER_DUPLICATE_LINE',
        `Duplicate line id ${id} in request.`,
        { lineId: id },
      );
    }
    seen.add(id);
  }
}

/** AUT-2690: a requested source bin of another site is reported as wrong site before any "frozen" check. */
export async function assertRequestedBinsOnSite(
  tx: Prisma.TransactionClient,
  tenantId: string,
  fromSiteId: string,
  locationIds: string[],
): Promise<void> {
  if (locationIds.length === 0) {
    return;
  }
  // site-scope-exempt: the check exists to find requested bins of a site other than the sending site
  const locations = await tx.storageLocation.findMany({
    where: { tenant_id: tenantId, id: { in: [...new Set(locationIds)] } },
    select: { id: true, site_id: true },
  });
  if (locations.some((location) => location.site_id !== fromSiteId)) {
    throw transferError(
      'STOCK_TRANSFER_BIN_WRONG_SITE',
      'Source bin belongs to another site than the sending site.',
    );
  }
}

export async function assertSourceBinsValid(
  tx: Prisma.TransactionClient,
  tenantId: string,
  fromSiteId: string,
  locationIds: string[],
): Promise<void> {
  if (locationIds.length === 0) {
    return;
  }
  const unique = [...new Set(locationIds)];
  const locations = await tx.storageLocation.findMany({
    where: { tenant_id: tenantId, site_id: fromSiteId, id: { in: unique } },
    select: {
      id: true,
      code: true,
      site_id: true,
      type: true,
      deletedAt: true,
    },
  });
  if (locations.length !== unique.length) {
    throw transferError(
      'STOCK_TRANSFER_SOURCE_BIN_INVALID',
      'Source location not found on the from-site.',
    );
  }
  for (const location of locations) {
    if (
      location.site_id !== fromSiteId ||
      location.type !== LocationType.bin ||
      location.deletedAt
    ) {
      throw transferError(
        'STOCK_TRANSFER_SOURCE_BIN_INVALID',
        'Location is not an active bin on the from-site.',
      );
    }
  }
}

export async function assertDestBinsValid(
  tx: Prisma.TransactionClient,
  tenantId: string,
  toSiteId: string,
  locationIds: string[],
): Promise<void> {
  if (locationIds.length === 0) {
    return;
  }
  const unique = [...new Set(locationIds)];
  const locations = await tx.storageLocation.findMany({
    where: { tenant_id: tenantId, site_id: toSiteId, id: { in: unique } },
    select: {
      id: true,
      code: true,
      site_id: true,
      type: true,
      is_active: true,
      deletedAt: true,
    },
  });
  if (locations.length !== unique.length) {
    throw transferError(
      'STOCK_TRANSFER_DEST_BIN_INVALID',
      'Destination location not found on the to-site.',
    );
  }
  for (const location of locations) {
    if (location.site_id !== toSiteId || location.type !== LocationType.bin) {
      throw transferError(
        'STOCK_TRANSFER_DEST_BIN_INVALID',
        'Location is not a bin on the to-site.',
      );
    }
    if (location.deletedAt || location.is_active === false) {
      throw locationInactive();
    }
  }
}

/**
 * Ruling 33: ship availability is atomic against on-hand minus reserved at
 * the source bins, under the ADR-0021 stock-row lock order (sorted ids).
 */
export async function assertShipAvailability(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  demands: Array<{
    lineId: string;
    sku: string;
    itemId: string;
    locationId: string;
    quantity: Decimal;
  }>,
): Promise<void> {
  const demandsByStock = new Map<string, Decimal>();
  for (const demand of demands) {
    const key = `${demand.itemId}:${demand.locationId}`;
    demandsByStock.set(
      key,
      (demandsByStock.get(key) ?? new Decimal(0)).add(demand.quantity),
    );
  }

  const candidateStocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      OR: [...demandsByStock.keys()].map((key) => {
        const [itemId, locationId] = key.split(':');
        return { catalog_item_id: itemId, location_id: locationId };
      }),
    },
    select: { id: true },
  });
  const lockedStocks = await lockStockRows(
    tx,
    tenantId,
    candidateStocks.map((stock) => stock.id).sort(),
  );
  for (const demand of demands) {
    const stock = lockedStocks.find(
      (row) =>
        row.catalog_item_id === demand.itemId &&
        row.location_id === demand.locationId,
    );
    const available = stock
      ? new Decimal(stock.quantity_on_hand).minus(
          new Decimal(stock.quantity_reserved),
        )
      : new Decimal(0);
    const required = demandsByStock.get(
      `${demand.itemId}:${demand.locationId}`,
    )!;
    if (available.lt(required)) {
      const locationCodes = await loadLocationCodes(tx, tenantId, siteId, [
        demand.locationId,
      ]);
      throw transferError(
        'STOCK_TRANSFER_INSUFFICIENT_STOCK',
        'Insufficient available stock at the source bin.',
        {
          lineId: demand.lineId,
          sku: demand.sku,
          locationCode: locationCodes.get(demand.locationId) ?? '',
          available: Decimal.max(available, 0).toString(),
          requested: required.toString(),
        },
      );
    }
  }
}

type LockedStockRow = {
  id: string;
  catalog_item_id: string;
  location_id: string;
  quantity_on_hand: Decimal;
  quantity_reserved: Decimal;
};

export async function lockStockRows(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sortedIds: string[],
): Promise<LockedStockRow[]> {
  if (sortedIds.length === 0) {
    return [];
  }
  // eslint-disable-next-line no-restricted-syntax -- ADR-0021 lock hierarchy: sorted stock-row locks under the site locks.
  return tx.$queryRaw<LockedStockRow[]>`
      SELECT id, catalog_item_id, location_id, quantity_on_hand, quantity_reserved
      FROM "inventory_stocks"
      WHERE tenant_id = ${tenantId}
        AND id IN (${Prisma.join(sortedIds)})
      ORDER BY id
      FOR UPDATE
    `;
}
