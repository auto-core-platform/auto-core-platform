import { LocationType, Prisma } from '@prisma/client';
import type { AtpService, AtpStockInput } from './atp.service.js';
import { pickPrimaryStockLocation } from './primary-stock-location.js';
import { catalogItemRevisionToJsonInteger } from './catalog-item-revision-json.util.js';
import { toOemNumberList } from './catalog-item-numbers.js';
import { toStockLevelValues } from './catalog-item-stock-level.js';
import { deactivationMarks } from './catalog-item-lifecycle.js';

type CatalogItemWithStocksAndBrand = Prisma.CatalogItemGetPayload<{
  include: {
    brand: true;
    stocks: { include: { location: true } };
    stockLevels: { select: { min_quantity: true; refill_to: true } };
    superseded_by: { select: { id: true; sku: true } };
    vendorArticles: {
      select: { vendor_id: true; last_cost: true; updatedAt: true };
    };
    defaultLocations: {
      select: {
        warehouse_root_id: true;
        location_id: true;
        location: { select: { name: true } };
      };
    };
  };
}> & {
  /** Stocks of any site with quantity, see `deactivationMarks`. */
  _count?: { stocks: number };
};

export function toAtpStockInput(
  stock: CatalogItemWithStocksAndBrand['stocks'][number],
): AtpStockInput {
  return {
    id: stock.id,
    locationId: stock.location_id,
    quantity_on_hand: stock.quantity_on_hand,
    quantity_reserved: stock.quantity_reserved,
  };
}

export function filterAtpStocks(
  stocks: CatalogItemWithStocksAndBrand['stocks'],
  siteId: string,
) {
  return stocks.filter(
    (stock) =>
      stock.location.site_id === siteId &&
      stock.location.type !== LocationType.staging_tote &&
      stock.location.type !== LocationType.in_transit &&
      stock.location.type !== LocationType.blocked,
  );
}

/** List column "Standardplatz": the site-wide default, else the first warehouse default (rows are ordered). */
function pickListDefaultLocationName(
  defaults: CatalogItemWithStocksAndBrand['defaultLocations'],
): string | null {
  const preferred =
    defaults.find((entry) => entry.warehouse_root_id === null) ?? defaults[0];
  return preferred?.location.name ?? null;
}

/** All default bins of the article in this site; the client picks per warehouse root (backend rule). */
function toDefaultLocations(
  defaults: CatalogItemWithStocksAndBrand['defaultLocations'],
): { warehouse_root_id: string | null; location_id: string }[] {
  return defaults.map((entry) => ({
    warehouse_root_id: entry.warehouse_root_id,
    location_id: entry.location_id,
  }));
}

/** Newest supplier price per vendor (purchase-side price source, before `cost_price`). */
export function toVendorCosts(
  articles: CatalogItemWithStocksAndBrand['vendorArticles'],
): { vendor_id: string; last_cost: number }[] {
  const newestFirst = [...(articles ?? [])].sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
  );
  const byVendor = new Map<string, number>();
  for (const article of newestFirst) {
    if (article.last_cost !== null && !byVendor.has(article.vendor_id)) {
      byVendor.set(article.vendor_id, Number(article.last_cost));
    }
  }
  return [...byVendor].map(([vendor_id, last_cost]) => ({
    vendor_id,
    last_cost,
  }));
}

/** Vendors supplying the item's brand; only loaded for other-brand searches. */
function toBrandVendors(
  item: CatalogItemWithStocksAndBrand,
): { id: string; name: string }[] | undefined {
  const brand = item.brand as {
    vendors?: { id: string; name: string }[];
  } | null;
  return brand?.vendors?.map((vendor) => ({
    id: vendor.id,
    name: vendor.name,
  }));
}

export function transformInventoryListItem(
  item: CatalogItemWithStocksAndBrand,
  atpService: AtpService,
  siteId: string,
  scopeLocationIds?: ReadonlySet<string>,
) {
  const eligibleStocks = filterAtpStocks(item.stocks, siteId);
  const totals = atpService.sumAtp(eligibleStocks.map(toAtpStockInput), {
    operation: 'inventory_list',
    tenantId: item.tenant_id,
  });
  const available = totals.quantityAvailable.toNumber();
  const brandVendors = toBrandVendors(item);

  const primaryLocation = pickPrimaryStockLocation(
    eligibleStocks,
    scopeLocationIds,
  );

  let status: 'IN_STOCK' | 'OUT_OF_STOCK' | 'SUPERSEDED';
  if (item.superseded_by) {
    status = 'SUPERSEDED';
  } else if (totals.quantityAvailable.gt(0)) {
    status = 'IN_STOCK';
  } else {
    status = 'OUT_OF_STOCK';
  }

  return {
    id: item.id,
    sku: item.sku,
    name: item.name,
    brand: item.brand?.name || '',
    brand_id: item.brand_id,
    revenue_group_id: item.revenue_group_id,
    ...(brandVendors ? { brand_vendors: brandVendors } : {}),
    ...(item.is_exchange_part ? { is_exchange_part: true } : {}),
    ...(item.core_charge_net != null
      ? { core_charge_net: item.core_charge_net.toString() }
      : {}),
    ...(item.is_starter_battery ? { is_starter_battery: true } : {}),
    price: Number(item.retail_price),
    cost_price: item.cost_price == null ? null : Number(item.cost_price),
    vendor_costs: toVendorCosts(item.vendorArticles),
    status,
    quantity_on_hand: totals.quantityOnHand.toNumber(),
    quantity_available: available,
    ...(item.stockLevels?.length
      ? toStockLevelValues(item.stockLevels[0])
      : {}),
    ...(totals.availabilityClamped ? { availability_clamped: true } : {}),
    unit: item.unit,
    warehouse_location: primaryLocation?.label ?? null,
    warehouse_location_quantity: primaryLocation?.quantity ?? null,
    warehouse_location_more: primaryLocation?.more ?? 0,
    default_location: pickListDefaultLocationName(item.defaultLocations),
    default_locations: toDefaultLocations(item.defaultLocations),
    revision: catalogItemRevisionToJsonInteger(item.revision),
    ...deactivationMarks(item),
    superseded_by: item.superseded_by
      ? { id: item.superseded_by.id, sku: item.superseded_by.sku }
      : null,
  };
}

export function transformInventoryDetailItem(
  item: CatalogItemWithStocksAndBrand,
  atpService: AtpService,
  siteId: string,
  availableSuccessor: {
    id: string;
    sku: string;
    quantity_available: number;
  } | null = null,
) {
  return {
    ...transformInventoryListItem(item, atpService, siteId),
    cost_price: Number(item.cost_price ?? 0),
    ean: item.ean ?? null,
    oem_numbers: toOemNumberList(item.oem_numbers),
    available_successor: availableSuccessor,
  };
}

export type { CatalogItemWithStocksAndBrand };
