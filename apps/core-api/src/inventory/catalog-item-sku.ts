import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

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

/** Tenant-scoped, case-insensitive lookup of another item with the same part number. */
export async function findSkuConflict(
  db: Pick<Prisma.TransactionClient, 'catalogItem'>,
  tenantId: string,
  sku: string,
  excludeItemId?: string,
): Promise<{ id: string } | null> {
  return await db.catalogItem.findFirst({
    where: {
      tenant_id: tenantId,
      sku: { equals: sku, mode: 'insensitive' },
      ...(excludeItemId ? { id: { not: excludeItemId } } : {}),
    },
    select: { id: true },
  });
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
