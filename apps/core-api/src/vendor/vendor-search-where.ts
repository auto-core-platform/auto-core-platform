import type { Prisma } from '@prisma/client';
import { nameFuzzy } from '../search/fuzzy-match.js';
import { parseSearchQuery } from '../search/search-query.parser.js';
import {
  vendorSearchMatchWhere,
  type VendorSearchOptions,
} from './vendor-search.js';

type VendorProbe = {
  vendor: {
    findMany(args: {
      where: Prisma.VendorWhereInput;
      select: { id: true };
      take: number;
    }): PromiseLike<{ id: string }[]>;
  };
};

/**
 * Search restriction of the supplier list. A misspelt name ("Bosh") that matches nothing inside `scope` falls back to
 * the Kölner Phonetik codes of the name, as the "Did you mean" hits of Strg+K do.
 */
export async function resolveVendorSearchWhere(
  db: VendorProbe,
  scope: Prisma.VendorWhereInput,
  text: string,
  options: VendorSearchOptions,
): Promise<Prisma.VendorWhereInput> {
  const strict = vendorSearchMatchWhere(text, options);
  const { phoneticCodes } = nameFuzzy(parseSearchQuery(text), () => []);
  if (phoneticCodes.length === 0) return strict;
  const [hit] = await db.vendor.findMany({
    where: { AND: [scope, strict] },
    select: { id: true },
    take: 1,
  });
  if (hit) return strict;
  return {
    AND: phoneticCodes.map((code) => ({ phonetic_codes: { has: code } })),
  };
}
