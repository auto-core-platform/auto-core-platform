import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CATALOG_ITEM_INACTIVE_CODE } from './catalog-item-lifecycle.js';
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

export type StockLevelPart = { unit: string; deactivated_at: Date | null };

export function sameStockLevel(
  a: StockLevelValues,
  b: StockLevelValues,
): boolean {
  return a.min_stock === b.min_stock && a.refill_to === b.refill_to;
}

/** mergeStockLevel plus: a deactivated part gets no new or different number. */
export function planStockLevel(
  part: StockLevelPart,
  input: StockLevelInput,
  stored: StockLevelValues,
): StockLevelValues {
  // No check of stored values: a fraction can be left on a piece item after a unit change.
  if (!hasStockLevelInput(input)) return stored;
  const after = mergeStockLevel(input, stored, part.unit);
  const newNumber =
    (after.min_stock !== null && after.min_stock !== stored.min_stock) ||
    (after.refill_to !== null && after.refill_to !== stored.refill_to);
  if (part.deactivated_at && newNumber) {
    throw new BadRequestException({
      code: CATALOG_ITEM_INACTIVE_CODE,
      message: 'A deactivated part takes no new stock limits.',
    });
  }
  return after;
}

type LevelDb = Pick<Prisma.TransactionClient, 'catalogItemStockLevel'>;

export interface StockLevelScope {
  tenantId: string;
  siteId: string;
  itemId: string;
}

function stockLevelKey(scope: StockLevelScope) {
  return {
    tenant_id: scope.tenantId,
    site_id: scope.siteId,
    catalog_item_id: scope.itemId,
  };
}

/** Without a minimum the row is removed. */
async function saveStockLevel(
  db: LevelDb,
  scope: StockLevelScope,
  after: StockLevelValues,
): Promise<void> {
  const key = stockLevelKey(scope);
  if (after.min_stock === null) {
    await db.catalogItemStockLevel.deleteMany({ where: key });
    return;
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
}

/** Writes the minimum and refill quantity of one article at one site; returns the values before and after. */
export async function writeStockLevel(
  db: LevelDb,
  scope: StockLevelScope,
  input: StockLevelInput,
  part: StockLevelPart,
): Promise<{ before: StockLevelValues; after: StockLevelValues }> {
  const before = toStockLevelValues(
    await db.catalogItemStockLevel.findFirst({ where: stockLevelKey(scope) }),
  );
  const after = planStockLevel(part, input, before);
  await saveStockLevel(db, scope, after);
  return { before, after };
}

/**
 * Bulk and import: stores merged values and raises the part's revision, so an edit page opened before
 * cannot overwrite them. The caller holds the part lock and read `updatedAt` under it.
 */
export async function changeStockLevel(
  tx: Prisma.TransactionClient,
  scope: StockLevelScope,
  after: StockLevelValues,
  partUpdatedAt: Date,
): Promise<void> {
  await saveStockLevel(tx, scope, after);
  // The trigger raises the revision on every update. The old `updatedAt` stays, so the import undo
  // does not see the part as modified.
  await tx.catalogItem.updateMany({
    where: { id: scope.itemId, tenant_id: scope.tenantId },
    data: { updatedAt: partUpdatedAt },
  });
}

/** Audit values of a change that touched only the limits. */
export function stockLevelAudit(
  siteId: string,
  values: StockLevelValues,
): { site_id: string; min_stock: number | null; refill_to: number | null } {
  return {
    site_id: siteId,
    min_stock: values.min_stock,
    refill_to: values.refill_to,
  };
}

const STOCK_LEVEL_AUDIT_KEYS = ['site_id', 'min_stock', 'refill_to'];

/** True for the `after` of a stockLevelAudit row; the import adds `importJobId`. */
export function isStockLevelAudit(after: unknown): boolean {
  if (typeof after !== 'object' || after === null || Array.isArray(after)) {
    return false;
  }
  const keys = Object.keys(after);
  return (
    STOCK_LEVEL_AUDIT_KEYS.every((key) => keys.includes(key)) &&
    keys.every(
      (key) => key === 'importJobId' || STOCK_LEVEL_AUDIT_KEYS.includes(key),
    )
  );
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
  part: StockLevelPart,
): Promise<{
  before: Partial<StockLevelValues>;
  after: Partial<StockLevelValues>;
}> {
  if (siteId === null) return { before: {}, after: {} };
  return writeStockLevel(db, { ...scope, siteId }, input, part);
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
