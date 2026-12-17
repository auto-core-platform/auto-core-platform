import { createHash } from 'node:crypto';

export const CATALOG_HIT_SKU_HASH_LENGTHS = [8, 12] as const;

/** Hash segment of the generated SKU of a workshop catalog hit. */
export function catalogHitSkuHash(
  tenantId: string,
  sourceSystem: string,
  externalId: string,
  hashLength: 8 | 12,
): string {
  return createHash('sha256')
    .update(`${tenantId}|${sourceSystem}|${externalId}`)
    .digest('hex')
    .slice(0, hashLength);
}

/** True when the SKU was generated for this catalog hit (not a readable article number). */
export function isCatalogHitSku(
  tenantId: string,
  item: {
    sku: string;
    source_system: string | null;
    external_article_id: string | null;
  },
): boolean {
  const { source_system: source, external_article_id: external } = item;
  if (source === null || external === null) {
    return false;
  }
  return CATALOG_HIT_SKU_HASH_LENGTHS.some((length) =>
    item.sku.endsWith(
      `-${catalogHitSkuHash(tenantId, source, external, length)}`,
    ),
  );
}
