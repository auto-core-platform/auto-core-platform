import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';
import { catalogCodeWhere } from '../inventory/catalog-code-match.js';
import { inventoryTermWhere } from '../inventory/inventory-search-where.js';
import { splitSearchTerms } from '../workshop/workshop-customer-name-search.helpers.js';

/** The part whose number, EAN or OEM number is the whole input. */
export function exactPartWhere(query: string): Prisma.CatalogItemWhereInput {
  const insensitive = 'insensitive' as const;
  const normalized = normalizeIdentifier(query);
  return {
    OR: [
      { sku: { equals: escapeLike(query), mode: insensitive } },
      ...(normalized
        ? [{ sku_search: { equals: normalized, mode: insensitive } }]
        : []),
      ...catalogCodeWhere(query),
    ],
  };
}

/**
 * Like the warehouse list: every word must match name, number or brand ("Hella 1026"); a scanned EAN or an OEM
 * number matches the whole input.
 */
export function partWordsWhere(
  query: string,
  folded = false,
): Prisma.CatalogItemWhereInput {
  const words = splitSearchTerms(query).map((word) =>
    inventoryTermWhere(word, folded),
  );
  return { OR: [{ AND: words }, ...catalogCodeWhere(query)] };
}

/**
 * Exact hits first, so they are never cut off by the limit. Folded spellings ("Olfilter" for "Ölfilter") only
 * count when the typed spelling finds nothing.
 */
export async function findExactFirst<Row extends { id: string }>(
  query: string,
  limit: number,
  find: (match: Prisma.CatalogItemWhereInput) => Promise<Row[]>,
): Promise<Row[]> {
  const [exact, literal] = await Promise.all([
    find(exactPartWhere(query)),
    find(partWordsWhere(query)),
  ]);
  const others =
    exact.length || literal.length
      ? literal
      : await find(partWordsWhere(query, true));
  const seen = new Set(exact.map((row) => row.id));
  return [...exact, ...others.filter((row) => !seen.has(row.id))].slice(
    0,
    limit,
  );
}
