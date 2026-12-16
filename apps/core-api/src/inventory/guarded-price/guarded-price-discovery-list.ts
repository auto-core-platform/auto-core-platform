import type { InventoryPriceOperation, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { GUARDED_PRICE_DISCOVERY_PAGE_SIZE } from './guarded-price.constants.js';
import type { PriceOperationDiscoveryCursor } from './guarded-price-discovery-cursor.js';
import { discoveryRetentionWhere } from './guarded-price-discovery-query.js';

export type GuardedPriceOperationPart = {
  partName: string | null;
  brand: string | null;
  partNumber: string | null;
};

export type GuardedPriceDiscoveryPage = {
  /** Scanned rows whose catalog item still exists (may be shorter than a full page). */
  page: InventoryPriceOperation[];
  /** Readable part data per catalog item id. */
  parts: Map<string, GuardedPriceOperationPart>;
  hasNextPage: boolean;
  /** Last scanned row, visible or not: the next cursor must start after it. */
  scanTail: InventoryPriceOperation | null;
};

function keysetWhere(
  cursor: PriceOperationDiscoveryCursor | null,
): Prisma.InventoryPriceOperationWhereInput {
  if (!cursor) {
    return {};
  }
  const acceptedAt = new Date(cursor.acceptedAt);
  return {
    OR: [
      { accepted_at: { lt: acceptedAt } },
      { accepted_at: acceptedAt, key: { lt: cursor.key } },
    ],
  };
}

/**
 * One keyset journal read (page + 1) and one catalog read for at most a page of ids.
 * Rows of hard-deleted catalog items are dropped after the scan; the journal has no
 * relation to `catalog_items` so the restore manifest expects no FK that would block
 * those deletes.
 */
export async function fetchGuardedPriceDiscoveryPage(
  prisma: PrismaService,
  tenantId: string,
  principalId: string,
  cursor: PriceOperationDiscoveryCursor | null,
): Promise<GuardedPriceDiscoveryPage> {
  const scanned = await prisma.inventoryPriceOperation.findMany({
    where: {
      AND: [
        { tenant_id: tenantId, principal_id: principalId },
        discoveryRetentionWhere(),
        keysetWhere(cursor),
      ],
    },
    orderBy: [{ accepted_at: 'desc' }, { key: 'desc' }],
    take: GUARDED_PRICE_DISCOVERY_PAGE_SIZE + 1,
  });
  const window = scanned.slice(0, GUARDED_PRICE_DISCOVERY_PAGE_SIZE);
  const liveItems = window.length
    ? await prisma.catalogItem.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: [...new Set(window.map((row) => row.item_id))] },
        },
        select: {
          id: true,
          name: true,
          external_article_id: true,
          sku: true,
          oem_numbers: true,
          brand: { select: { name: true } },
        },
      })
    : [];
  const parts = new Map(
    liveItems.map((item) => [item.id, toOperationPart(item)] as const),
  );
  return {
    page: window.filter((row) => parts.has(row.item_id)),
    parts,
    hasNextPage: scanned.length > GUARDED_PRICE_DISCOVERY_PAGE_SIZE,
    scanTail: window.at(-1) ?? null,
  };
}

/**
 * Workshop catalog hits (the only items with an external article id) carry a generated technical SKU key:
 * show the first OEM number instead. Manual and supplier-imported SKUs are the readable part number.
 */
export function toOperationPart(item: {
  name: string;
  sku: string;
  external_article_id: string | null;
  oem_numbers: Prisma.JsonValue | null;
  brand: { name: string } | null;
}): GuardedPriceOperationPart {
  const oem = Array.isArray(item.oem_numbers)
    ? item.oem_numbers.find(
        (value): value is string => typeof value === 'string' && value !== '',
      )
    : undefined;
  return {
    partName: item.name,
    brand: item.brand?.name ?? null,
    partNumber: item.external_article_id === null ? item.sku : (oem ?? null),
  };
}
