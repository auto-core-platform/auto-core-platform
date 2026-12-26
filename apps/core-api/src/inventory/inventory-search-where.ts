import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';
import { foldSearchText } from '../search/phonetic.js';

const MAX_SEARCH_LENGTH = 100;
/** One folded letter ("ae" → "a") would match nearly every name. */
const MIN_FOLDED_LENGTH = 2;

/**
 * The word in the folded name (`search_key`), so "groesser" and "grosser" find "größer" (AUT-3131).
 * Empty for input too short to fold.
 */
export function foldedNameWhere(term: string): Prisma.CatalogItemWhereInput[] {
  const folded = foldSearchText(term);
  return folded.length >= MIN_FOLDED_LENGTH
    ? [{ search_key: { contains: escapeLike(folded) } }]
    : [];
}

/** Parts search terms are capped (AUT-2386); longer or repeated (array) input is a 400. */
export function assertInventorySearchLength(search: unknown): void {
  if (search === undefined) return;
  if (typeof search !== 'string' || search.length > MAX_SEARCH_LENGTH) {
    throw new BadRequestException(
      `search must be a string of at most ${MAX_SEARCH_LENGTH} characters`,
    );
  }
}

/**
 * One search word matches name (also in its folded spelling), SKU, brand or the separator-free SKU. `%`, `_` and `\` match
 * literally (AUT-2386); the SKU form is alphanumeric only, so it needs no escaping.
 */
export function inventoryTermWhere(term: string): Prisma.CatalogItemWhereInput {
  const normalized = normalizeIdentifier(term);
  const literal = {
    contains: escapeLike(term),
    mode: 'insensitive' as const,
  };
  return {
    OR: [
      { name: literal },
      { sku: literal },
      ...(normalized
        ? [
            {
              sku_search: {
                contains: normalized,
                mode: 'insensitive' as const,
              },
            },
          ]
        : []),
      { brand: { name: literal } },
      ...foldedNameWhere(term),
    ],
  };
}
