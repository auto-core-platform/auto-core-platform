import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { foldSearchText } from '../search/phonetic.js';

/** Forms of address and titles that are not part of a name (folded spelling). */
const SALUTATIONS = new Set(
  'herr hr frau fr mr mrs ms firma fa familie fam dr mag ing dipl prof'.split(
    ' ',
  ),
);

/** The words of a name without case, umlaut spelling, punctuation and form of address, in a fixed order. */
function nameWords(name: string): string[] {
  const words = foldSearchText(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const own = words.filter((word) => !SALUTATIONS.has(word));
  return (own.length > 0 ? own : words).sort();
}

export type NamedCustomer = {
  first_name: string;
  last_name: string;
  company_name?: string | null;
};

/** AUT-3780: same person ("Herr Mustermann Max") or same company name. */
export function isSameRequesterName(
  requested: string,
  customer: NamedCustomer,
): boolean {
  const key = nameWords(requested).join(' ');
  if (!key) return false;
  return [
    `${customer.first_name} ${customer.last_name}`,
    customer.company_name ?? '',
  ].some((candidate) => nameWords(candidate).join(' ') === key);
}

/** Database prefilter for `isSameRequesterName` on the folded `search_key`; null for a name without words. */
export function requesterNameWhere(
  requested: string,
): Prisma.CustomerWhereInput | null {
  const words = nameWords(requested);
  if (words.length === 0) return null;
  return {
    AND: words.map((word) => ({
      search_key: { contains: escapeLike(word) },
    })),
  };
}
