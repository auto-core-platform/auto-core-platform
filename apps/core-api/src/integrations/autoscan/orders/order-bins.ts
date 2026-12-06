import type { PrismaService } from '../../../prisma/prisma.service.js';
import { loadScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import type { OrderStorageView } from './order-view.js';

/**
 * Stock bins per article in the target's scope, in the order the DMS takes them: the default bin, then the
 * rest by available quantity and code. The reserved bin of a line goes first when the line is built. Stock
 * that is reserved for an order is not available, so it is not offered.
 */
export async function storagesByItem(
  prisma: PrismaService,
  itemIds: string[],
  target: ScannerSiteTarget,
): Promise<Map<string, OrderStorageView[]>> {
  const byItem = new Map<string, OrderStorageView[]>();
  if (itemIds.length === 0) {
    return byItem;
  }
  const scope = await loadScopeIds(
    prisma,
    target.siteId,
    target.warehouseLocationId,
  );
  const [stocks, defaults] = await Promise.all([
    prisma.inventoryStock.findMany({
      where: {
        site_id: target.siteId,
        catalog_item_id: { in: itemIds },
        location_id: { in: [...scope] },
        quantity_on_hand: { gt: 0 },
        location: { type: 'bin', deletedAt: null },
      },
      select: {
        catalog_item_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
        location: { select: { id: true, code: true, name: true } },
      },
    }),
    prisma.catalogItemDefaultLocation.findMany({
      where: { site_id: target.siteId, catalog_item_id: { in: itemIds } },
      select: { catalog_item_id: true, location_id: true },
    }),
  ]);
  const defaultBin = new Map(
    defaults.map((d) => [`${d.catalog_item_id}:${d.location_id}`, true]),
  );
  const rows = stocks
    .map((s) => ({
      itemId: s.catalog_item_id,
      locationId: s.location.id,
      code: s.location.code,
      name: s.location.name,
      available: s.quantity_on_hand.sub(s.quantity_reserved),
      isDefault: defaultBin.has(`${s.catalog_item_id}:${s.location.id}`),
    }))
    .filter((s) => s.available.gt(0))
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) ||
        b.available.comparedTo(a.available) ||
        a.code.localeCompare(b.code),
    );
  for (const s of rows) {
    const list = byItem.get(s.itemId) ?? [];
    list.push({ code: s.code, name: s.name, quantity: s.available });
    byItem.set(s.itemId, list);
  }
  return byItem;
}
