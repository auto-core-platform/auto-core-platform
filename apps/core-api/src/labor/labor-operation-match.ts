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
  /** How closely the code equals the input, see {@link codeGrade}; 0 when it does not. */
  codeGrade: number;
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

/** Lower case without accents and separators; {@link compactSearchText} also folds ae/oe/ue. */
function plainText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** Entries kept; the cache is emptied when it is full. */
const MAX_CACHED_TEXTS = 20_000;

/** Normalized forms by row text, so a catalogue is normalized once and not on every keystroke. */
const rowForms = new Map<string, { plain: string; folded: string }>();

function formsOf(text: string): { plain: string; folded: string } {
  let forms = rowForms.get(text);
  if (!forms) {
    if (rowForms.size >= MAX_CACHED_TEXTS) rowForms.clear();
    forms = { plain: plainText(text), folded: compactSearchText(text) };
    rowForms.set(text, forms);
  }
  return forms;
}

/**
 * Pieces of which a word must contain at least one to match with one typo: its first or last two letters survive a
 * single edit; a swap of the middle letters of a four-letter word needs the swapped form.
 */
function typoPieces(word: string): string[] {
  if (word.length < 4 || /\p{N}/u.test(word)) return [];
  const swapped =
    word.length === 4 ? [word[0] + word[2] + word[1] + word[3]] : [];
  return [word.slice(0, 2), word.slice(-2), ...swapped];
}

/**
 * Cheap test that runs before the matching rules, which cost several normalizations per word of a row: false only
 * when the row cannot match. With `similar` a word may be one typo away.
 */
function prefilter(
  query: string,
  similar: boolean,
): (fields: SearchField[]) => boolean {
  const parts = query
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map((part) => {
      const folded = compactSearchText(part);
      return {
        plain: plainText(part),
        folded: [folded, ...(similar ? typoPieces(folded) : [])],
      };
    });
  return (fields) => {
    const { plain, folded } = formsOf(
      fields.map((field) => field.value).join(' '),
    );
    return parts.every(
      (part) =>
        plain.includes(part.plain) ||
        part.folded.some((piece) => folded.includes(piece)),
    );
  };
}

const withoutSeparators = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Different codes of one tenant may be equal once normalized ("10-1" and "1-01", "A-10" and "AE-10"), so the code as
 * typed ranks above one that is equal without separators, and that above one equal only after umlaut folding.
 */
function codeGrade(code: string, query: string): number {
  if (compactSearchText(query) === '') return 0;
  if (code.trim().toLowerCase() === query.trim().toLowerCase()) return 3;
  if (withoutSeparators(code) === withoutSeparators(query)) return 2;
  return compactSearchText(code) === compactSearchText(query) ? 1 : 0;
}

/** Matching rows in the order given. */
export function matchLaborOperations(
  rows: LaborMatchRow[],
  query: string,
): LaborMatch[] {
  const text = query.slice(0, MAX_QUERY_LENGTH);
  const candidates = rows.map((row) => ({ row, fields: fieldsOf(row) }));
  const matchWith = (
    match: typeof matchLiteral,
    similar: boolean,
  ): LaborMatch[] => {
    const mayMatch = prefilter(text, similar);
    return candidates.flatMap(({ row, fields }) => {
      const hit = mayMatch(fields) ? match(text, fields) : null;
      return hit
        ? [
            {
              id: row.id,
              codeGrade: codeGrade(row.code, text),
              score: PURCHASE_ORDER_MATCH_SCORE[hit.tier],
            },
          ]
        : [];
    });
  };
  const literal = matchWith(matchLiteral, false);
  return literal.length > 0 ? literal : matchWith(matchFuzzy, true);
}

/** Exact code first, then by match quality; ties keep their order. */
export function rankByRelevance(matches: LaborMatch[]): LaborMatch[] {
  return [...matches].sort(
    (a, b) => b.codeGrade - a.codeGrade || b.score - a.score,
  );
}

/** Exact code first, everything else stays in the order the user sorted by. */
export function pinExactCode(matches: LaborMatch[]): LaborMatch[] {
  return [...matches].sort((a, b) => b.codeGrade - a.codeGrade);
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
