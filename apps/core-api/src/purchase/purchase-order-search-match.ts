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
  index?: ValueIndex;
}

/**
 * A text without separators, with and without the umlaut spellings folded. Folding alone would turn "DOE123" into
 * "do123" but leave the plate "DO-E 123" as "doe123", so a hit in either form counts.
 */
interface SearchForm {
  folded: string;
  plain: string;
}

/** A value cut at its separators, with each form joined once: the match loops only read it. */
interface ValueIndex {
  segments: SearchForm[];
  joined: SearchForm;
  /** For every character of a joined form, the segment it comes from. */
  owners: Record<keyof SearchForm, number[]>;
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

const SEPARATORS = /[^\p{L}\p{M}\p{N}]+/u;

function searchWords(query: string): SearchWord[] {
  return query.split(/\s+/).flatMap((word) => {
    const parts = word.split(SEPARATORS).filter(Boolean).map(formOf);
    return parts.length > 0 ? [{ ...formOf(word), parts }] : [];
  });
}

/** The value at its own separators: "PO-2026-0261" is "po", "2026", "0261". */
function indexOfField(field: SearchField): ValueIndex {
  if (field.index) return field.index;
  const segments = field.value.split(SEPARATORS).filter(Boolean).map(formOf);
  const owners = (key: keyof SearchForm) =>
    segments.flatMap((segment, i) =>
      Array<number>(segment[key].length).fill(i),
    );
  return (field.index = {
    segments,
    joined: {
      folded: segments.map((segment) => segment.folded).join(''),
      plain: segments.map((segment) => segment.plain).join(''),
    },
    owners: { folded: owners('folded'), plain: owners('plain') },
  });
}

/**
 * The segments a text covers without separators: it lies inside one segment or starts where a segment starts, so
 * "0260" is not found in "2026-0261". Null when it is not there or a segment already serves another number.
 */
function runOf(
  { joined, owners }: ValueIndex,
  text: SearchForm,
  used?: Set<number>,
): number[] | null {
  for (const key of ['folded', 'plain'] as const) {
    for (
      let at = joined[key].indexOf(text[key]);
      at >= 0 && at < joined[key].length;
      at = joined[key].indexOf(text[key], at + 1)
    ) {
      const first = owners[key][at];
      const last = owners[key][at + text[key].length - 1];
      if (first !== last && owners[key][at - 1] === first) continue;
      const covered = Array.from(
        { length: last - first + 1 },
        (_, i) => first + i,
      );
      if (!covered.some((index) => used?.has(index))) return covered;
    }
  }
  return null;
}

function isTypoOf(word: string, token: string): boolean {
  if (word.length < MIN_TYPO_WORD_LENGTH || /\p{N}/u.test(word)) return false;
  return withinOneEdit(word, token);
}

/**
 * The segments of a value that a word takes: the word as written, or each of its parts in its own segment (digit groups
 * in order), so "PO-106" finds "PO-2026-0106" like "PO 106". With `similar`, a part may be one edit away from a segment.
 */
function claim(
  word: SearchWord,
  field: SearchField,
  used: Set<number>,
  similar: boolean,
): number[] | null {
  const index = indexOfField(field);
  const { segments } = index;
  const whole = runOf(index, word, used);
  if (whole) return whole;
  const taken: number[] = [];
  // The groups of a number keep their order; name parts ("Parts-Hella") may come in any.
  const inOrder = word.parts.some((part) => /\p{N}/u.test(part.plain));
  for (const part of word.parts) {
    const from = inOrder ? (taken.at(-1) ?? -1) + 1 : 0;
    const next = segments.findIndex(
      (segment, index) =>
        index >= from &&
        !used.has(index) &&
        !taken.includes(index) &&
        (segment.folded.includes(part.folded) ||
          segment.plain.includes(part.plain) ||
          (similar && isTypoOf(part.folded, segment.folded))),
    );
    if (next < 0) return null;
    taken.push(next);
  }
  return taken;
}

function phraseTier(
  index: ValueIndex,
  phrase: SearchForm,
): PurchaseOrderMatchTier | null {
  if (!runOf(index, phrase)) return null;
  const { folded, plain } = index.joined;
  if (folded === phrase.folded || plain === phrase.plain) return 'exact';
  return folded.startsWith(phrase.folded) || plain.startsWith(phrase.plain)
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
    const tier = phraseTier(indexOfField(field), phrase);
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

/**
 * Every word somewhere in the values, no two numbers on the same segment; visible values are preferred, so they need no
 * hint. Long words choose first, so a short one cannot take their place.
 */
function matchWords(
  words: SearchWord[],
  fields: SearchField[],
  similar: boolean,
): SearchField[] | null {
  const ordered = [...fields].sort(
    (a, b) => Number(b.visible ?? false) - Number(a.visible ?? false),
  );
  const taken = new Map<SearchField, Set<number>>();
  const found = new Map<SearchWord, SearchField>();
  for (const word of [...words].sort(
    (a, b) => b.plain.length - a.plain.length,
  )) {
    // Only numbers hold a segment: "Öl Filter" both lie in "Ölfilter", "123 UA" in "123UA".
    const number = /\p{N}/u.test(word.plain);
    const hit = ordered.some((field) => {
      const used = (number && taken.get(field)) || new Set<number>();
      const covered = claim(word, field, used, similar);
      if (!covered) return false;
      if (number) taken.set(field, new Set([...used, ...covered]));
      found.set(word, field);
      return true;
    });
    if (!hit) return null;
  }
  return words.map((word) => found.get(word)!);
}

/** An input without a letter or digit ("%", "_") is looked up as written. */
function matchSymbols(
  query: string,
  fields: SearchField[],
): FieldsMatch | null {
  const symbols = query.trim();
  const found = symbols
    ? fields.find((field) => field.value.includes(symbols))
    : undefined;
  return found ? { tier: 'contains', reason: reasonOf([found]) } : null;
}

/** Literal match of the query against the values, null when there is none. */
export function matchLiteral(
  query: string,
  fields: SearchField[],
): FieldsMatch | null {
  const words = searchWords(query);
  if (words.length === 0) return matchSymbols(query, fields);
  const phrase = matchPhrase(query, fields);
  if (phrase) return phrase;
  const used = matchWords(words, fields, false);
  return used ? { tier: 'words', reason: reasonOf(used) } : null;
}

/** Like {@link matchLiteral}, but a word may be one edit away from a word of a value. */
export function matchFuzzy(
  query: string,
  fields: SearchField[],
): FieldsMatch | null {
  const words = searchWords(query);
  if (words.length === 0) return null;
  const used = matchWords(words, fields, true);
  return used ? { tier: 'fuzzy', reason: reasonOf(used) } : null;
}
