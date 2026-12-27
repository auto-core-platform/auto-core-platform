/**
 * Matching rules of the purchase order search (AUT-3296), shared by the list and Strg+K. Separators, case, accents
 * and word order do not matter; a typo of one letter is forgiven for words, never for numbers. The supplier picker
 * in core-web (`vendor-search-match.ts`) follows the same rules.
 */
import { withinOneEdit } from '../search/fuzzy-match.js';
import { foldSearchText } from '../search/phonetic.js';

/** Shorter words have too many neighbours within one edit. */
const MIN_TYPO_WORD_LENGTH = 4;

export const PURCHASE_ORDER_MATCH_SCORE = {
  exact: 1,
  prefix: 0.8,
  contains: 0.5,
  words: 0.45,
  fuzzy: 0.3,
} as const;

export type PurchaseOrderMatchTier = keyof typeof PURCHASE_ORDER_MATCH_SCORE;

export interface SearchField {
  value: string;
  /** Already shown on the hit (order number, supplier), so it needs no "why" hint. */
  visible?: boolean;
  /** Filled on first use: rows that share a value share the field, so it is folded once. */
  compact?: string;
}

export interface FieldsMatch {
  tier: PurchaseOrderMatchTier;
  /** Hidden values that explain the hit; null when the visible ones do. */
  reason: string | null;
}

/** Folded letters and digits only: "PO-2026-0002" and "po 2026 0002" are the same. */
export function compactSearchText(value: string): string {
  return foldSearchText(value).replace(/[^\p{L}\p{N}]/gu, '');
}

export function searchWords(query: string): string[] {
  return query.split(/\s+/).map(compactSearchText).filter(Boolean);
}

const compactOf = (field: SearchField): string =>
  (field.compact ??= compactSearchText(field.value));

function isTypoOf(word: string, value: string): boolean {
  if (word.length < MIN_TYPO_WORD_LENGTH || /\p{N}/u.test(word)) return false;
  return foldSearchText(value)
    .split(/[^\p{L}\p{N}]+/u)
    .some((token) => token !== '' && withinOneEdit(word, token));
}

function reasonOf(fields: SearchField[]): string | null {
  const hidden = fields.filter((field) => !field.visible);
  const values = [...new Set(hidden.map((field) => field.value))];
  return values.length > 0 ? values.slice(0, 2).join(' · ') : null;
}

/** The whole input inside one value: "PO20260002" in "PO-2026-0002". */
function matchPhrase(
  phrase: string,
  fields: SearchField[],
): FieldsMatch | null {
  const found = fields.flatMap((field) => {
    const text = compactOf(field);
    if (!text.includes(phrase)) return [];
    const tier: PurchaseOrderMatchTier =
      text === phrase
        ? 'exact'
        : text.startsWith(phrase)
          ? 'prefix'
          : 'contains';
    return [{ field, tier }];
  });
  if (found.length === 0) return null;
  const best = found.reduce((a, b) =>
    PURCHASE_ORDER_MATCH_SCORE[b.tier] > PURCHASE_ORDER_MATCH_SCORE[a.tier] ||
    (b.tier === a.tier && b.field.visible && !a.field.visible)
      ? b
      : a,
  );
  return { tier: best.tier, reason: reasonOf([best.field]) };
}

/** Every word somewhere in the values; visible values are preferred, so they need no hint. */
function matchWords(
  words: string[],
  fields: SearchField[],
  hits: (word: string, field: SearchField) => boolean,
): SearchField[] | null {
  const ordered = [...fields].sort(
    (a, b) => Number(b.visible ?? false) - Number(a.visible ?? false),
  );
  const used = words.map((word) => ordered.find((field) => hits(word, field)));
  return used.every((field) => field !== undefined) ? used : null;
}

const containsWord = (word: string, field: SearchField) =>
  compactOf(field).includes(word);

/** Literal match of the query against the values, null when there is none. */
export function matchLiteral(
  query: string,
  fields: SearchField[],
): FieldsMatch | null {
  const words = searchWords(query);
  if (words.length === 0) return null;
  const phrase = matchPhrase(words.join(''), fields);
  if (phrase) return phrase;
  const used = matchWords(words, fields, containsWord);
  return used ? { tier: 'words', reason: reasonOf(used) } : null;
}

/** Like {@link matchLiteral}, but a word may be one edit away from a word of a value. */
export function matchFuzzy(
  query: string,
  fields: SearchField[],
): FieldsMatch | null {
  const words = searchWords(query);
  if (words.length === 0) return null;
  const used = matchWords(
    words,
    fields,
    (word, field) => containsWord(word, field) || isTypoOf(word, field.value),
  );
  return used ? { tier: 'fuzzy', reason: reasonOf(used) } : null;
}
