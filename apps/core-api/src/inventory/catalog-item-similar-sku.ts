import type { Prisma } from '@prisma/client';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';
import { skuKey } from './catalog-item-sku.js';

const MAX_SIMILAR = 5;

export interface SimilarSkuItem {
  id: string;
  sku: string;
  brand_id: number | null;
  unit: string;
}

/**
 * Items of the tenant whose part number differs only in separators and case (AUT-3130, on the
 * generated `sku_search`). Exact case-insensitive matches are left out: they are the hard
 * duplicate of `findSkuConflict`. `brandId` narrows to that brand (`null`: items without brand).
 */
export async function findSimilarSkuItems(
  db: Pick<Prisma.TransactionClient, 'catalogItem'>,
  tenantId: string,
  sku: string,
  brandId?: number | null,
): Promise<SimilarSkuItem[]> {
  const normalized = normalizeIdentifier(sku);
  if (!normalized) return [];
  const rows = await db.catalogItem.findMany({
    where: {
      tenant_id: tenantId,
      // ILIKE on PostgreSQL; the normalised form is alphanumeric, so no wildcards.
      sku_search: { equals: normalized, mode: 'insensitive' },
      ...(brandId === undefined ? {} : { brand_id: brandId }),
    },
    select: { id: true, sku: true, brand_id: true, unit: true },
    orderBy: [{ sku: 'asc' }, { id: 'asc' }],
    take: MAX_SIMILAR,
  });
  const key = skuKey(sku);
  return rows.filter((row) => skuKey(row.sku) !== key);
}
