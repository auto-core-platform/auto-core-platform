import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';

export const CATALOG_ITEM_SKU_TAKEN_CODE = 'CATALOG_ITEM_SKU_TAKEN';

/** Stored form of a part number: surrounding whitespace removed (AUT-1461). */
export function trimSku(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/** Comparison key: part numbers are unique per tenant regardless of case. */
export function skuKey(sku: string): string {
  return sku.trim().toUpperCase();
}

export function skuTakenError(sku: string): ConflictException {
  return new ConflictException({
    code: CATALOG_ITEM_SKU_TAKEN_CODE,
    message: `Catalog item with SKU ${sku} already exists`,
  });
}

/**
 * Tenant-scoped lookup of another item with the same part number. The ILIKE `contains` filter is
 * only a candidate prefilter (wildcards escaped); the decision uses `skuKey`, the same normalisation
 * as the unique index `upper(btrim(sku))`, so stored values with edge whitespace are caught too.
 */
export async function findSkuConflict(
  db: Pick<Prisma.TransactionClient, 'catalogItem'>,
  tenantId: string,
  sku: string,
  excludeItemId?: string,
): Promise<{ id: string } | null> {
  const key = skuKey(sku);
  const candidates = await db.catalogItem.findMany({
    where: {
      tenant_id: tenantId,
      sku: { contains: escapeLike(key), mode: 'insensitive' },
      ...(excludeItemId ? { id: { not: excludeItemId } } : {}),
    },
    select: { id: true, sku: true },
    take: 100,
  });
  const match = candidates.find((item) => skuKey(item.sku) === key);
  return match ? { id: match.id } : null;
}

/**
 * Read lookup by part number: exact case-insensitive match first (stored SKUs are trimmed since
 * AUT-1461), so the capped prefilter of `findSkuConflict` cannot hide an existing part for short
 * keys; falls back to it for legacy rows with edge whitespace.
 */
export async function findSkuHolder(
  db: Pick<Prisma.TransactionClient, 'catalogItem'>,
  tenantId: string,
  sku: string,
): Promise<{ id: string } | null> {
  const key = skuKey(sku);
  // `equals` + insensitive is an ILIKE on PostgreSQL: escape wildcards and re-check the row.
  const row = await db.catalogItem.findFirst({
    where: {
      tenant_id: tenantId,
      sku: { equals: escapeLike(key), mode: 'insensitive' },
    },
    select: { id: true, sku: true },
  });
  return row && skuKey(row.sku) === key
    ? { id: row.id }
    : await findSkuConflict(db, tenantId, sku);
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
