import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { sellableSiteStockWhere } from './inventory-site-stock.js';
import { assertStockQuantityValid } from './stock-quantity-unit.js';
import type { AtpService } from './atp.service.js';

/** Highest minimum / refill quantity that can be entered. */
export const MAX_STOCK_LEVEL_QUANTITY = 1_000_000;

export interface StockLevelInput {
  min_stock?: number | null;
  refill_to?: number | null;
}

export interface StockLevelValues {
  min_stock: number | null;
  refill_to: number | null;
}

export const NO_STOCK_LEVEL: StockLevelValues = {
  min_stock: null,
  refill_to: null,
};

type StockLevelRow = {
  min_quantity: Prisma.Decimal;
  refill_to: Prisma.Decimal | null;
};

export function toStockLevelValues(
  row: StockLevelRow | null | undefined,
): StockLevelValues {
  if (!row) return NO_STOCK_LEVEL;
  return {
    min_stock: Number(row.min_quantity),
    refill_to: row.refill_to === null ? null : Number(row.refill_to),
  };
}

export function hasStockLevelInput(input: StockLevelInput): boolean {
  return input.min_stock !== undefined || input.refill_to !== undefined;
}

function invalidStockLevel(): never {
  throw new BadRequestException({
    code: 'INVENTORY_STOCK_LEVEL_INVALID',
    message: 'The refill quantity needs a minimum and must not be below it.',
  });
}

/**
 * The values after the change: an omitted field keeps the stored one, null clears it.
 * Without a minimum there is nothing to store, so a refill quantity alone is refused.
 */
export function mergeStockLevel(
  input: StockLevelInput,
  stored: StockLevelValues,
  unit: string,
): StockLevelValues {
  const merged: StockLevelValues = {
    min_stock:
      input.min_stock === undefined ? stored.min_stock : input.min_stock,
    refill_to:
      input.refill_to === undefined ? stored.refill_to : input.refill_to,
  };
  // Clearing only the minimum clears the pair.
  if (input.min_stock === null && input.refill_to === undefined) {
    return NO_STOCK_LEVEL;
  }
  const { min_stock: min, refill_to: refill } = merged;
  if (refill !== null && (min === null || refill < min)) invalidStockLevel();
  for (const quantity of [min, refill]) {
    if (quantity !== null) assertStockQuantityValid({ unit, quantity });
  }
  return merged;
}

type LevelDb = Pick<Prisma.TransactionClient, 'catalogItemStockLevel'>;

export interface StockLevelScope {
  tenantId: string;
  siteId: string;
  itemId: string;
}

/** Writes the minimum and refill quantity of one article at one site; returns the values before and after. */
export async function writeStockLevel(
  db: LevelDb,
  scope: StockLevelScope,
  input: StockLevelInput,
  unit: string,
): Promise<{ before: StockLevelValues; after: StockLevelValues }> {
  const key = {
    tenant_id: scope.tenantId,
    site_id: scope.siteId,
    catalog_item_id: scope.itemId,
  };
  const before = toStockLevelValues(
    await db.catalogItemStockLevel.findFirst({ where: key }),
  );
  const after = mergeStockLevel(input, before, unit);
  if (after.min_stock === null) {
    await db.catalogItemStockLevel.deleteMany({ where: key });
    return { before, after };
  }
  const values = {
    min_quantity: after.min_stock,
    refill_to: after.refill_to,
  };
  await db.catalogItemStockLevel.upsert({
    where: { tenant_id_site_id_catalog_item_id: key },
    create: { ...key, ...values },
    update: values,
  });
  return { before, after };
}

/** The site an edit writes its levels for; null when the request carries neither value. */
export async function stockLevelSiteId(
  input: StockLevelInput,
  getSiteId: () => Promise<string>,
): Promise<string | null> {
  return hasStockLevelInput(input) ? getSiteId() : null;
}

/** For an edit: `siteId` is null when the request carries neither value; then nothing is read or written. */
export async function writeStockLevelAt(
  db: LevelDb,
  {
    siteId,
    ...scope
  }: Omit<StockLevelScope, 'siteId'> & { siteId: string | null },
  input: StockLevelInput,
  unit: string,
): Promise<{
  before: Partial<StockLevelValues>;
  after: Partial<StockLevelValues>;
}> {
  if (siteId === null) return { before: {}, after: {} };
  return writeStockLevel(db, { ...scope, siteId }, input, unit);
}

/** Read-only client: also satisfied by the cursor list's snapshot transaction. */
type BelowMinimumDb = {
  [Table in 'catalogItemStockLevel' | 'inventoryStock']: Pick<
    Prisma.TransactionClient[Table],
    'findMany'
  >;
};

/** Articles whose available stock at the site is below their minimum (same stock rows as the list quantity). */
export async function findBelowMinimumItemIds(
  db: BelowMinimumDb,
  atpService: AtpService,
  scope: { tenantId: string; siteId: string },
): Promise<string[]> {
  const levels = await db.catalogItemStockLevel.findMany({
    where: { tenant_id: scope.tenantId, site_id: scope.siteId },
    select: { catalog_item_id: true, min_quantity: true },
  });
  if (levels.length === 0) return [];
  const available = await loadSiteAvailability(db, atpService, {
    ...scope,
    itemIds: levels.map((level) => level.catalog_item_id),
  });
  return levels
    .filter((level) =>
      (available.get(level.catalog_item_id) ?? ZERO).lt(level.min_quantity),
    )
    .map((level) => level.catalog_item_id);
}

const ZERO = new Prisma.Decimal(0);

/** Available (on hand minus reserved) sellable stock per article at one site. */
export async function loadSiteAvailability(
  db: Pick<BelowMinimumDb, 'inventoryStock'>,
  atpService: AtpService,
  scope: { tenantId: string; siteId: string; itemIds: string[] },
): Promise<Map<string, Prisma.Decimal>> {
  const stocks = await db.inventoryStock.findMany({
    where: { ...sellableSiteStockWhere(scope), site_id: scope.siteId },
    select: {
      id: true,
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  });
  const byItem = new Map<string, typeof stocks>();
  for (const stock of stocks) {
    const list = byItem.get(stock.catalog_item_id);
    if (list) list.push(stock);
    else byItem.set(stock.catalog_item_id, [stock]);
  }
  return new Map(
    [...byItem].map(([itemId, rows]) => [
      itemId,
      atpService.sumAtp(
        rows.map((row) => ({
          id: row.id,
          locationId: row.location_id,
          quantity_on_hand: row.quantity_on_hand,
          quantity_reserved: row.quantity_reserved,
        })),
        { operation: 'inventory_stock_levels', tenantId: scope.tenantId },
      ).quantityAvailable,
    ]),
  );
}
