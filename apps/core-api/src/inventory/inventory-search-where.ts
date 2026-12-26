import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';

const MAX_SEARCH_LENGTH = 100;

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
 * One search word matches name, SKU, brand or the separator-free SKU. `%`, `_` and `\` match
 * literally (AUT-2386); the SKU form is alphanumeric only, so it needs no escaping.
 */
export function inventoryTermWhere(term: string): Prisma.CatalogItemWhereInput {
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
    ],
  };
}
