import type { Prisma } from '@prisma/client';

/** Shorter inputs are far too ambiguous for an exact EAN/OEM match. */
const MIN_CODE_LENGTH = 4;

/** Same normalisation as the DB trigger on `catalog_items.oem_normalized`: upper case, letters and digits only. */
export function normalizeCatalogCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * OR-branches matching an article by exact EAN or by OEM number without separators ("04E-115 561" finds
 * "04E115561"). Combine with `tenant_id` by the caller; served by `catalog_items_tenant_ean_idx` and the
 * GIN index `catalog_items_oem_normalized_idx`.
 */
export function catalogCodeWhere(
  search: string | undefined,
): Prisma.CatalogItemWhereInput[] {
  const ean = search?.trim() ?? '';
  const oem = normalizeCatalogCode(ean);
  if (ean.length < MIN_CODE_LENGTH || oem.length < MIN_CODE_LENGTH) return [];
  return [{ ean }, { oem_normalized: { has: oem } }];
}

/** Which code matched an article, for the "found via EAN …" hint; null when it matched by name or SKU. */
export function describeCodeMatch(
  item: { ean: string | null; oem_normalized: readonly string[] },
  search: string,
): 'ean' | 'oem' | null {
  const text = search.trim();
  if (item.ean !== null && item.ean === text) return 'ean';
  return item.oem_normalized.includes(normalizeCatalogCode(text))
    ? 'oem'
    : null;
}
