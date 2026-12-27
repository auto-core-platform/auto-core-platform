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
  form?: SearchForm;
}

/**
 * A text without separators, with and without the umlaut spellings folded. Folding alone would turn "DOE123" into
 * "do123" but leave the plate "DO-E 123" as "doe123", so a hit in either form counts.
 */
interface SearchForm {
  folded: string;
  plain: string;
}

interface SearchWord extends SearchForm {
  /** The word split at its separators ("PO-106": "po", "106"). */
  parts: SearchForm[];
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

const formOf = (value: string): SearchForm => ({
  folded: compactSearchText(value),
  plain: value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}]/gu, ''),
});

function searchWords(query: string): SearchWord[] {
  return query.split(/\s+/).flatMap((word) => {
    const parts = word
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter(Boolean)
      .map(formOf);
    return parts.length > 0 ? [{ ...formOf(word), parts }] : [];
  });
}

const fieldForm = (field: SearchField): SearchForm =>
  (field.form ??= formOf(field.value));

const includes = (text: SearchForm, part: SearchForm): boolean =>
  text.folded.includes(part.folded) || text.plain.includes(part.plain);

function isTypoOf(word: string, value: string): boolean {
  if (word.length < MIN_TYPO_WORD_LENGTH || /\p{N}/u.test(word)) return false;
  return foldSearchText(value)
    .split(/[^\p{L}\p{N}]+/u)
    .some((token) => token !== '' && withinOneEdit(word, token));
}

/** The word as written, or all its parts inside the same value, so "PO-106" finds "PO-2026-0106" like "PO 106". */
function containsWord(word: SearchWord, field: SearchField): boolean {
  const text = fieldForm(field);
  return (
    includes(text, word) || word.parts.every((part) => includes(text, part))
  );
}

function resemblesWord(word: SearchWord, field: SearchField): boolean {
  const text = fieldForm(field);
  return (
    containsWord(word, field) ||
    word.parts.every(
      (part) => includes(text, part) || isTypoOf(part.folded, field.value),
    )
  );
}

function phraseTier(
  text: SearchForm,
  phrase: SearchForm,
): PurchaseOrderMatchTier | null {
  if (!includes(text, phrase)) return null;
  if (text.folded === phrase.folded || text.plain === phrase.plain) {
    return 'exact';
  }
  return text.folded.startsWith(phrase.folded) ||
    text.plain.startsWith(phrase.plain)
    ? 'prefix'
    : 'contains';
}

function reasonOf(fields: SearchField[]): string | null {
  const hidden = fields.filter((field) => !field.visible);
  const values = [...new Set(hidden.map((field) => field.value))];
  return values.length > 0 ? values.slice(0, 2).join(' · ') : null;
}

/** The whole input inside one value: "PO20260002" in "PO-2026-0002". */
function matchPhrase(query: string, fields: SearchField[]): FieldsMatch | null {
  const phrase = formOf(query);
  const found = fields.flatMap((field) => {
    const tier = phraseTier(fieldForm(field), phrase);
    return tier ? [{ field, tier }] : [];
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
  words: SearchWord[],
  fields: SearchField[],
  hits: (word: SearchWord, field: SearchField) => boolean,
): SearchField[] | null {
  const ordered = [...fields].sort(
    (a, b) => Number(b.visible ?? false) - Number(a.visible ?? false),
  );
  const used = words.map((word) => ordered.find((field) => hits(word, field)));
  return used.every((field) => field !== undefined) ? used : null;
}

/** Literal match of the query against the values, null when there is none. */
export function matchLiteral(
  query: string,
  fields: SearchField[],
): FieldsMatch | null {
  const words = searchWords(query);
  if (words.length === 0) return null;
  const phrase = matchPhrase(query, fields);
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
  const used = matchWords(words, fields, resemblesWord);
  return used ? { tier: 'fuzzy', reason: reasonOf(used) } : null;
}
