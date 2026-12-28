import { phoneticSearchCodes } from './phonetic.js';
import type { ParsedSearchQuery } from './search.types.js';
import type { ScoredRow } from './search-ranking.js';

/**
 * Fault-tolerant matching shared by the search providers (AUT-1248).
 *
 * Raw SQL is banned in application code (ADR-0013), so `similarity()` is not available. Candidates come from a
 * typed, tenant-scoped ILIKE query on short fragments of the term (served by the AUT-661/664 trigram GIN indexes);
 * the trigram similarity (plain pg_trgm `similarity()` per word, Jaccard over trigrams) is then computed here. Thresholds
 * are therefore not interchangeable with DB-side `word_similarity`.
 */

/** Minimum word similarity for a hit (start value 0.4 from the ticket); `SEARCH_FUZZY_THRESHOLD` overrides it. */
export const DEFAULT_FUZZY_THRESHOLD = 0.4;
/** Fuzzy hits are only added while there are fewer exact/prefix/contains hits than this. */
export const FUZZY_FEW_EXACT = 3;
/** Shortest term that may be matched fuzzily; shorter input has too few trigrams. */
const MIN_FUZZY_TERM_LENGTH = 4;
const MAX_FRAGMENTS = 6;
/** Upper bound of candidate rows read per query before similarity is computed. */
export const FUZZY_CANDIDATE_LIMIT = 100;
/** Fuzzy scores stay below the contains tier (0.5), so exact and prefix hits always rank first. */
const FUZZY_SCORE_CEILING = 0.4;
/** Phonetic hits rank behind every trigram hit (their lowest score is threshold 0.4 × ceiling 0.4 = 0.16). */
const PHONETIC_SCORE = 0.1;

export function fuzzyThreshold(
  env: string | undefined = process.env.SEARCH_FUZZY_THRESHOLD,
): number {
  const value = Number(env);
  return env && Number.isFinite(value) && value > 0 && value <= 1
    ? value
    : DEFAULT_FUZZY_THRESHOLD;
}

function normalize(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function words(value: string): string[] {
  return normalize(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** pg_trgm trigram set of one word: padded with two leading and one trailing space. */
function trigrams(word: string): Set<string> {
  const padded = `  ${word} `;
  const set = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i++) set.add(padded.slice(i, i + 3));
  return set;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared++;
  return shared / (a.size + b.size - shared);
}

/** Best similarity of one term against any word of the text (1 when the word is equal). */
export function wordSimilarity(term: string, text: string): number {
  const termGrams = trigrams(normalize(term));
  let best = 0;
  for (const word of words(text)) {
    best = Math.max(best, jaccard(termGrams, trigrams(word)));
  }
  return best;
}

/** Every term must be similar to some field; the score is the weakest term's best field. */
export function fuzzySimilarity(
  terms: string[],
  fields: (string | null | undefined)[],
): number {
  const texts = fields.filter((field): field is string => !!field);
  if (terms.length === 0 || texts.length === 0) return 0;
  return Math.min(
    ...terms.map((term) =>
      Math.max(...texts.map((text) => wordSimilarity(term, text))),
    ),
  );
}

/** Edit distance of at most one (insert, delete, replace, swap of neighbours). */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const restA = a.slice(i);
  const restB = b.slice(i);
  if (restA.length === restB.length) {
    return (
      restA.slice(1) === restB.slice(1) ||
      (restA[0] === restB[1] &&
        restA[1] === restB[0] &&
        restA.slice(2) === restB.slice(2))
    );
  }
  return restA.length > restB.length
    ? restA.slice(1) === restB
    : restB.slice(1) === restA;
}

/** `minLength` lets the last fragment be shorter than `size` (shifted cutting only). */
function chunkText(
  text: string,
  size: number,
  offset: number,
  minLength = size,
): string[] {
  const chunks: string[] = [];
  for (
    let i = offset;
    i + minLength <= text.length && chunks.length < MAX_FRAGMENTS;
    i += size
  ) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}

function groupsOf(chunks: string[]): string[][] {
  if (chunks.length < 3) return chunks.map((chunk) => [chunk]);
  return chunks.map((_, skipped) =>
    chunks.filter((_chunk, index) => index !== skipped),
  );
}

/**
 * Candidate conditions as groups: a row qualifies when it contains every fragment of at least one group (groups are
 * OR-ed, the fragments of a group AND-ed). The term is cut into non-overlapping fragments and each group omits one of
 * them, so a typo that damages one fragment is tolerated, while a row that merely shares one common fragment ("mann")
 * does not fill the candidate window. A swap of two neighbours across a fragment boundary damages two fragments, so
 * the same is done for a second cutting shifted by one character (its last fragment may have two characters),
 * where that swap lies inside one fragment. The shifted groups only count with three fragments. With fewer than
 * three fragments each fragment is its own group; terms and plates of 4–6 characters keep that limit (a typo inside
 * the single fragment or a swap across its boundary finds no candidates).
 */
export function fragmentGroups(text: string, size: number): string[][] {
  const shifted = chunkText(text, size, 1, Math.min(size, 2));
  // Single-fragment groups are weak filters, so the shifted cutting only adds groups when it has three fragments.
  const groups = [
    ...groupsOf(chunkText(text, size, 0)),
    ...(shifted.length >= 3 ? groupsOf(shifted) : []),
  ];
  const seen = new Set<string>();
  return groups.filter((group) => {
    const key = group.join('|');
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

export function candidateAnchors(term: string): string[][] {
  const text = normalize(term).replace(/[^a-z0-9]/g, '');
  if (text.length < MIN_FUZZY_TERM_LENGTH) return [];
  return fragmentGroups(text, text.length >= 12 ? 4 : 3);
}

/** Fuzzy applies to free-text names only, never to identifiers (document numbers, VIN, SKU, e-mail). */
export function isFuzzyEligible(query: ParsedSearchQuery): boolean {
  return (
    query.kind === 'name' &&
    query.terms.some((term) => term.length >= MIN_FUZZY_TERM_LENGTH)
  );
}

export interface FuzzyOptions<T extends { id: string }> {
  limit: number;
  /** Rows already found by the exact, prefix and contains tiers. */
  exact: ScoredRow<T>[];
  /** Fragments the candidate query looks for; empty means the input is not fuzzy-eligible. */
  anchors: string[][];
  /** Tenant-scoped candidate query: rows containing one of the anchors in a fuzzy field (at most `take`). */
  fetchCandidates: (anchors: string[][], take: number) => Promise<T[]>;
  /** 0..1; rows below the threshold are dropped. */
  similarity: (row: T) => number;
  threshold?: number;
  /** Kölner Phonetik codes of the search words (AUT-1250); empty means no phonetic lookup. */
  phoneticCodes?: string[];
  /** Tenant-scoped query: rows whose stored `phonetic_codes` contain every code (at most `take`). */
  fetchPhonetic?: (codes: string[], take: number) => Promise<T[]>;
}

/**
 * Appends similarity hits behind the exact hits when there are only a few of them. Similarity hits score below every
 * match tier and are never duplicates of an exact hit.
 */
export async function appendFuzzyMatches<T extends { id: string }>({
  limit,
  exact,
  anchors,
  fetchCandidates,
  similarity,
  threshold = fuzzyThreshold(),
  phoneticCodes = [],
  fetchPhonetic,
}: FuzzyOptions<T>): Promise<ScoredRow<T>[]> {
  if (exact.length >= FUZZY_FEW_EXACT) return exact;
  const seen = new Set(exact.map(({ row }) => row.id));
  const similar =
    anchors.length === 0
      ? []
      : (await fetchCandidates(anchors, FUZZY_CANDIDATE_LIMIT))
          .filter((row) => !seen.has(row.id))
          .map((row) => ({ row, value: similarity(row) }))
          .filter(({ value }) => value >= threshold)
          .sort((a, b) => b.value - a.value)
          .slice(0, limit)
          .map(({ row, value }) => ({
            row,
            score: value * FUZZY_SCORE_CEILING,
            fuzzy: true,
          }));
  const phonetic =
    fetchPhonetic && phoneticCodes.length > 0
      ? (await fetchPhonetic(phoneticCodes, limit + similar.length))
          .filter((row) => !seen.has(row.id))
          .map((row) => ({ row, score: PHONETIC_SCORE, fuzzy: true }))
      : [];
  const known = new Set(similar.map(({ row }) => row.id));
  return [
    ...exact,
    ...similar,
    ...phonetic.filter(({ row }) => !known.has(row.id)).slice(0, limit),
  ];
}

/** VAT ID shape (ATU12345675, DE123456789): an identifier, never a misspelt name (AUT-3706). */
const VAT_ID_RE = /^[a-z]{2}u?\d{7,}[a-z0-9]*$/i;

function containsVatId(query: ParsedSearchQuery): boolean {
  return [query.text.replace(/[\s.-]/g, ''), ...query.terms].some((value) =>
    VAT_ID_RE.test(value),
  );
}

/** Name-like input: anchors of the longest term, and the similarity of all terms against the row's text fields. */
export function nameFuzzy<T>(
  query: ParsedSearchQuery,
  fields: (row: T) => (string | null | undefined)[],
): {
  anchors: string[][];
  similarity: (row: T) => number;
  phoneticCodes: string[];
} {
  const longest = [...query.terms].sort((a, b) => b.length - a.length)[0];
  const fuzzy = !containsVatId(query);
  return {
    anchors: fuzzy && isFuzzyEligible(query) ? candidateAnchors(longest) : [],
    phoneticCodes:
      fuzzy && query.kind === 'name' ? phoneticSearchCodes(query.terms) : [],
    similarity: (row) => fuzzySimilarity(query.terms, fields(row)),
  };
}

/** Plate input: at most one differing character on the normalised plate. */
export function plateFuzzy<T>(
  query: ParsedSearchQuery,
  plateOf: (row: T) => string | null,
): { anchors: string[][]; similarity: (row: T) => number } {
  const plate = query.kind === 'plate' ? query.plate : null;
  return {
    anchors: plate && plate.length >= 4 ? fragmentGroups(plate, 2) : [],
    similarity: (row) => {
      const other = plateOf(row);
      return plate && other && withinOneEdit(plate, other) ? 1 : 0;
    },
  };
}

/** `OR` over the fields and fragment groups; a group with several fragments requires all of them. */
export function anchorConditions<W>(
  fields: readonly string[],
  anchors: string[][],
): W[] {
  const contains = (field: string, anchor: string) => ({
    [field]: { contains: anchor, mode: 'insensitive' },
  });
  return fields.flatMap((field) =>
    anchors.map(
      (group) =>
        (group.length === 1
          ? contains(field, group[0])
          : { AND: group.map((anchor) => contains(field, anchor)) }) as W,
    ),
  );
}

/** Marks a result as a similarity hit ("Meinten Sie …"). */
export function fuzzyFlag({ fuzzy }: { fuzzy?: boolean }): { fuzzy?: true } {
  return fuzzy ? { fuzzy: true } : {};
}
