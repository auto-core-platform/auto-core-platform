/**
 * Labor operation search (AUT-3452): words in any order, umlaut spellings and separators ignored ("br900" = "BR-900"),
 * a one-letter typo forgiven when nothing matches as typed. Matching reuses the purchase order search rules; raw SQL
 * is banned (ADR-0013), so the tenant's rows are matched in memory.
 */
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  compactSearchText,
  matchFuzzy,
  matchLiteral,
  PURCHASE_ORDER_MATCH_SCORE,
  type SearchField,
} from '../purchase/purchase-order-search-match.js';

/** Longer input is cut off, so that the work per row stays bounded. */
const MAX_QUERY_LENGTH = 100;

export interface LaborMatchRow {
  id: string;
  code: string;
  description: string;
  category?: { name: string } | null;
}

export interface LaborMatch {
  id: string;
  exactCode: boolean;
  /** Higher is better. */
  score: number;
}

function fieldsOf(row: LaborMatchRow): SearchField[] {
  return [
    { value: row.code },
    { value: row.description },
    ...(row.category ? [{ value: row.category.name }] : []),
  ];
}

/** Matching rows in the order given. */
export function matchLaborOperations(
  rows: LaborMatchRow[],
  query: string,
): LaborMatch[] {
  const text = query.slice(0, MAX_QUERY_LENGTH);
  const code = compactSearchText(text);
  const candidates = rows.map((row) => ({ row, fields: fieldsOf(row) }));
  const matchWith = (match: typeof matchLiteral): LaborMatch[] =>
    candidates.flatMap(({ row, fields }) => {
      const hit = match(text, fields);
      return hit
        ? [
            {
              id: row.id,
              exactCode: code !== '' && compactSearchText(row.code) === code,
              score: PURCHASE_ORDER_MATCH_SCORE[hit.tier],
            },
          ]
        : [];
    });
  const literal = matchWith(matchLiteral);
  return literal.length > 0 ? literal : matchWith(matchFuzzy);
}

/** Exact code first, then by match quality; ties keep their order. */
export function rankByRelevance(matches: LaborMatch[]): LaborMatch[] {
  return [...matches].sort(
    (a, b) => Number(b.exactCode) - Number(a.exactCode) || b.score - a.score,
  );
}

/** Exact code first, everything else stays in the order the user sorted by. */
export function pinExactCode(matches: LaborMatch[]): LaborMatch[] {
  return [...matches].sort((a, b) => Number(b.exactCode) - Number(a.exactCode));
}

export async function findLaborOperationMatches(
  prisma: PrismaService,
  {
    where,
    query,
    orderBy = [{ code: 'asc' }],
    withCategory = false,
  }: {
    where: Prisma.LaborOperationWhereInput & { tenant_id: string };
    query: string;
    orderBy?: Prisma.LaborOperationFindManyArgs['orderBy'];
    withCategory?: boolean;
  },
): Promise<LaborMatch[]> {
  const rows = await prisma.laborOperation.findMany({
    where,
    select: {
      id: true,
      code: true,
      description: true,
      ...(withCategory && { category: { select: { name: true } } }),
    },
    orderBy,
  });
  return matchLaborOperations(rows, query);
}

/** Puts rows read with `id: { in: ids }` back into the order of `ids`. */
export function inIdOrder<T extends { id: string }>(
  ids: string[],
  rows: T[],
): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
