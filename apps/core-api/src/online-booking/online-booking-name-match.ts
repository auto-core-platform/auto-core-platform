import type { Prisma, PrismaClient } from '@prisma/client';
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

/** Rows read per requested name; the public form controls the name, so the lookup is always bounded. */
export const NAME_LOOKUP_LIMIT = 50;
/** A name is searched by "contains" only with several words, one of them at least this long. */
const MIN_SEARCH_WORD_LENGTH = 3;

/** `search_key` is `concat_ws(' ', first, last, company)`: an empty part leaves a blank at either end. */
function paddedKeys(words: string[]): string[] {
  const orders = [words.join(' '), [...words].reverse().join(' ')];
  const blanks = ['', ' ', '  '];
  return [...new Set(orders)].flatMap((name) =>
    blanks.flatMap((before) =>
      blanks.map((after) => `${before}${name}${after}`),
    ),
  );
}

/** Database prefilter on the folded `search_key`; null for a name without words. */
export function requesterNameWhere(
  requested: string,
): Prisma.CustomerWhereInput | null {
  const words = nameWords(requested);
  if (words.length === 0) return null;
  const selective =
    words.length > 1 &&
    words.some((word) => word.length >= MIN_SEARCH_WORD_LENGTH);
  if (!selective) return { search_key: { in: paddedKeys(words) } };
  return {
    AND: words.map((word) => ({
      search_key: { contains: escapeLike(word) },
    })),
  };
}

/**
 * Ids of customers that may carry one of the names; `isSameRequesterName` decides. One capped query per distinct
 * name, so a broad name cannot crowd out another one.
 */
export async function findRequesterNameIds(
  client: PrismaClient | Prisma.TransactionClient,
  tenantId: string,
  requested: string[],
): Promise<string[]> {
  const wheres = new Map(
    requested.map((name) => [
      nameWords(name).join(' '),
      requesterNameWhere(name),
    ]),
  );
  const found = await Promise.all(
    [...wheres.values()]
      .filter((where) => where !== null)
      .map((where) =>
        client.customer.findMany({
          where: { tenant_id: tenantId, ...where },
          select: { id: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: NAME_LOOKUP_LIMIT,
        }),
      ),
  );
  return [...new Set(found.flat().map((row) => row.id))];
}
