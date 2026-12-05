import { Prisma } from '@prisma/client';
import { STOCK_ENABLED_LOCATION_TYPES } from '../inventory/ledger.service.js';

import Decimal = Prisma.Decimal;

const STOCK_TYPES = [...STOCK_ENABLED_LOCATION_TYPES];

/** Ids of `rootId` and all its descendants, from the site's (id, parent) pairs. */
export function collectSubtreeIds(
  locations: readonly { id: string; parent_id: string | null }[],
  rootId: string,
): Set<string> {
  const childrenOf = new Map<string, string[]>();
  for (const location of locations) {
    if (location.parent_id) {
      childrenOf.set(location.parent_id, [
        ...(childrenOf.get(location.parent_id) ?? []),
        location.id,
      ]);
    }
  }
  const ids = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    for (const childId of childrenOf.get(queue.shift()!) ?? []) {
      if (!ids.has(childId)) {
        ids.add(childId);
        queue.push(childId);
      }
    }
  }
  return ids;
}

export interface CountScopeInput {
  tenantId: string;
  siteId: string;
  scope: 'SITE' | 'WAREHOUSE' | 'LOCATION_SUBTREE' | 'ITEM_LIST';
  rootLocationId: string | null;
  itemIds: readonly string[];
}

/** Snapshot of the stock rows a count covers: one line seed per item and bin. */
export async function snapshotCountScope(
  tx: Prisma.TransactionClient,
  input: CountScopeInput,
): Promise<
  { catalogItemId: string; locationId: string; expectedQty: Decimal }[]
> {
  let locationFilter: { in: string[] } | undefined;
  if (input.rootLocationId) {
    const locations = await tx.storageLocation.findMany({
      where: {
        tenant_id: input.tenantId,
        site_id: input.siteId,
        deletedAt: null,
      },
      select: { id: true, parent_id: true },
    });
    locationFilter = {
      in: [...collectSubtreeIds(locations, input.rootLocationId)],
    };
  }
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: input.tenantId,
      site_id: input.siteId,
      quantity_on_hand: { gt: 0 },
      ...(locationFilter ? { location_id: locationFilter } : {}),
      ...(input.scope === 'ITEM_LIST'
        ? { catalog_item_id: { in: [...input.itemIds] } }
        : {}),
      location: {
        deletedAt: null,
        type: { in: STOCK_TYPES },
      },
    },
    select: {
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
    },
  });
  return stocks.map((stock) => ({
    catalogItemId: stock.catalog_item_id,
    locationId: stock.location_id,
    expectedQty: stock.quantity_on_hand,
  }));
}
