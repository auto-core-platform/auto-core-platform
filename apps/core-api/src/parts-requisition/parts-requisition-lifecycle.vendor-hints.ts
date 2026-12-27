import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import type {
  ShortageVendorCostDto,
  ShortageVendorUseDto,
} from './dto/parts-shortage-response.dto.js';
import { formatUnitPrice } from '../common/utils/unit-price.js';

/** What the shortage queue needs to preselect a vendor and suggest its price (AUT-2782). */
export type ShortageVendorHints = {
  vendorCosts: ShortageVendorCostDto[];
  vendorHistory: ShortageVendorUseDto[];
  brandHasVendor: boolean;
};

type HintClient = Pick<
  Prisma.TransactionClient,
  'vendorArticle' | 'vendor' | 'brand' | 'purchaseOrderItem'
>;

type VendorUse = { itemId: string; vendorId: string; lastOrderedAt: Date };

type HintLine = {
  catalog_item_id: string | null;
  catalog_item: { brand_id: number | null } | null;
};

export function emptyVendorHints(): ShortageVendorHints {
  return { vendorCosts: [], vendorHistory: [], brandHasVendor: true };
}

function append<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Newest `last_cost` per article and vendor (newest `updatedAt`, then lowest id). */
async function loadVendorCosts(
  prisma: HintClient,
  tenantId: string,
  itemIds: string[],
): Promise<Map<string, ShortageVendorCostDto[]>> {
  const articles = await prisma.vendorArticle.findMany({
    where: {
      tenant_id: tenantId,
      catalog_item_id: { in: itemIds },
      last_cost: { not: null },
    },
    select: { catalog_item_id: true, vendor_id: true, last_cost: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
  });
  const result = new Map<string, ShortageVendorCostDto[]>();
  for (const article of articles) {
    const known = result.get(article.catalog_item_id);
    if (known?.some((cost) => cost.vendorId === article.vendor_id)) continue;
    append(result, article.catalog_item_id, {
      vendorId: article.vendor_id,
      unitCost: formatUnitPrice(article.last_cost ?? 0),
    });
  }
  return result;
}

/**
 * When each vendor was last ordered from at the active site, per article, newest first.
 * One query for all articles: `groupBy` cannot group across the order relation, so the rows are reduced here.
 */
async function loadVendorUses(
  prisma: HintClient,
  tenantId: string,
  siteId: string,
  itemIds: string[],
): Promise<VendorUse[]> {
  const lines = await prisma.purchaseOrderItem.findMany({
    where: {
      tenant_id: tenantId,
      catalog_item_id: { in: itemIds },
      purchase_order: {
        tenant_id: tenantId,
        site_id: siteId,
        status: { not: PurchaseOrderStatus.CANCELLED },
      },
    },
    select: {
      catalog_item_id: true,
      purchase_order: { select: { vendor_id: true, createdAt: true } },
    },
  });
  const latest = new Map<string, VendorUse>();
  for (const { catalog_item_id: itemId, purchase_order: order } of lines) {
    const key = `${itemId}:${order.vendor_id}`;
    const known = latest.get(key);
    if (known && known.lastOrderedAt >= order.createdAt) continue;
    latest.set(key, {
      itemId,
      vendorId: order.vendor_id,
      lastOrderedAt: order.createdAt,
    });
  }
  return [...latest.values()].sort(
    (left, right) =>
      right.lastOrderedAt.getTime() - left.lastOrderedAt.getTime() ||
      left.vendorId.localeCompare(right.vendorId),
  );
}

async function loadVendorHistory(
  prisma: HintClient,
  tenantId: string,
  siteId: string,
  itemIds: string[],
): Promise<Map<string, ShortageVendorUseDto[]>> {
  const uses = await loadVendorUses(prisma, tenantId, siteId, itemIds);
  const result = new Map<string, ShortageVendorUseDto[]>();
  if (uses.length === 0) return result;
  const vendors = await prisma.vendor.findMany({
    where: {
      tenant_id: tenantId,
      is_active: true,
      id: { in: [...new Set(uses.map((use) => use.vendorId))] },
    },
    select: { id: true, name: true, supportedBrands: { select: { id: true } } },
  });
  const byId = new Map(vendors.map((vendor) => [vendor.id, vendor]));
  for (const use of uses) {
    const vendor = byId.get(use.vendorId);
    if (!vendor) continue;
    append(result, use.itemId, {
      vendorId: vendor.id,
      vendorName: vendor.name,
      brandIds: vendor.supportedBrands.map((brand) => brand.id),
      lastOrderedAt: use.lastOrderedAt,
    });
  }
  return result;
}

/** Article brands at least one active vendor of the tenant carries. */
async function loadServedBrands(
  prisma: HintClient,
  tenantId: string,
  lines: readonly HintLine[],
): Promise<Set<number>> {
  const brandIds = [
    ...new Set(
      lines.flatMap((line) => line.catalog_item?.brand_id ?? ([] as number[])),
    ),
  ];
  if (brandIds.length === 0) return new Set();
  // AUT-4351: a vendor without assigned brands serves every brand.
  const unrestricted = await prisma.vendor.findFirst({
    where: {
      tenant_id: tenantId,
      is_active: true,
      supportedBrands: { none: {} },
    },
    select: { id: true },
  });
  if (unrestricted) return new Set(brandIds);
  const brands = await prisma.brand.findMany({
    where: {
      id: { in: brandIds },
      vendors: { some: { tenant_id: tenantId, is_active: true } },
    },
    select: { id: true },
  });
  return new Set(brands.map((brand) => brand.id));
}

/** Loads the hints of all lines at once and returns the lookup per article. */
export async function loadVendorHints(
  prisma: HintClient,
  tenantId: string,
  siteId: string,
  lines: readonly HintLine[],
): Promise<(itemId: string, brandId: number | null) => ShortageVendorHints> {
  const itemIds = [
    ...new Set(lines.flatMap((line) => line.catalog_item_id ?? [])),
  ];
  if (itemIds.length === 0) return () => emptyVendorHints();
  const costs = await loadVendorCosts(prisma, tenantId, itemIds);
  const history = await loadVendorHistory(prisma, tenantId, siteId, itemIds);
  const served = await loadServedBrands(prisma, tenantId, lines);
  return (itemId, brandId) => ({
    vendorCosts: costs.get(itemId) ?? [],
    vendorHistory: history.get(itemId) ?? [],
    brandHasVendor: brandId === null || served.has(brandId),
  });
}
