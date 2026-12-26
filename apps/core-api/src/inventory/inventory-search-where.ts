import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';
import { foldSearchText } from '../search/phonetic.js';

const MAX_SEARCH_LENGTH = 100;
/** One folded letter ("ae" → "a") would match nearly every name. */
const MIN_FOLDED_LENGTH = 2;
/** A shorter key ("oel" → "ol") only matches at a word start, not inside "Bolzen" or "Rolle". */
const MIN_SUBSTRING_LENGTH = 3;
const WORD_SEPARATORS = [' ', '-', '/', '(', '.', ','];

/**
 * The word in the folded name (`search_key`), so "groesser" and "grosser" find "größer" (AUT-3131).
 * Null for input too short to fold.
 */
export function foldedNameWhere(
  term: string,
): Prisma.CatalogItemWhereInput | null {
  const folded = foldSearchText(term);
  if (folded.length < MIN_FOLDED_LENGTH) return null;
  const key = escapeLike(folded);
  if (folded.length >= MIN_SUBSTRING_LENGTH) {
    return { search_key: { contains: key } };
  }
  return {
    OR: [
      { search_key: { startsWith: key } },
      ...WORD_SEPARATORS.map((separator) => ({
        search_key: { contains: `${separator}${key}` },
      })),
    ],
  };
}

/** Letters and digits the SKU form would drop: "öl" would shrink to "l" and match any SKU with an L. */
const NON_ASCII_LETTER_OR_DIGIT = /(?![A-Za-z0-9])[\p{L}\p{M}\p{N}]/u;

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
 * One search word matches name, SKU, brand or the separator-free SKU, with `folded` also the folded name. `%`, `_`
 * and `\` match literally (AUT-2386); the SKU form is alphanumeric only, so it needs no escaping.
 */
export function inventoryTermWhere(
  term: string,
  folded = false,
): Prisma.CatalogItemWhereInput {
  const foldedName = folded ? foldedNameWhere(term) : null;
  const normalized = NON_ASCII_LETTER_OR_DIGIT.test(term)
    ? ''
    : normalizeIdentifier(term);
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
      ...(foldedName ? [foldedName] : []),
    ],
  };
}
