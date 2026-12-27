/**
 * Supplier picker search (AUT-3296). Same rules as the order list and Strg+K
 * (`core-api/src/purchase/purchase-order-search-match.ts`): separators, case, accents and word order do not matter,
 * one typo is forgiven in words, and similar hits show only when nothing matches literally.
 */
const MIN_TYPO_WORD_LENGTH = 4;

const EXTRA_FOLDS: Record<string, string> = {
  ß: "ss",
  ẞ: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  ħ: "h",
  ı: "i",
  þ: "th",
};

function fold(value: string): string {
  return value
    .toLowerCase()
    .replace(/[ßẞæœøđðłħıþ]/g, (char) => EXTRA_FOLDS[char])
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/([aou])e/g, "$1");
}

/**
 * A text without separators, with and without the umlaut spellings folded: folding alone would turn "DOE123" into
 * "do123" but leave "DO-E 123" as "doe123", so a hit in either form counts.
 */
type SearchForm = { folded: string; plain: string };

/** The word split at its separators is in `parts` ("KD-55": "kd", "55"). */
type SearchWord = SearchForm & { parts: SearchForm[] };

const formOf = (value: string): SearchForm => ({
  folded: fold(value).replace(/[^\p{L}\p{N}]/gu, ""),
  plain: value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, ""),
});

const SEPARATORS = /[^\p{L}\p{M}\p{N}]+/u;

/** The value at its own separators: "KD-55" is "kd", "55". */
const segmentsOf = (value: string): SearchForm[] =>
  value.split(SEPARATORS).filter(Boolean).map(formOf);

/**
 * The segments a text covers without separators: it lies inside one segment or starts where a segment starts, so
 * "0260" is not found in "2026-0261". Null when it is not there or a segment already serves another word.
 */
function runOf(
  segments: SearchForm[],
  text: SearchForm,
  used?: Set<number>,
): number[] | null {
  for (const key of ["folded", "plain"] as const) {
    const owners = segments.flatMap((segment, index) =>
      Array<number>(segment[key].length).fill(index),
    );
    const joined = segments.map((segment) => segment[key]).join("");
    for (
      let at = joined.indexOf(text[key]);
      at >= 0 && at < owners.length;
      at = joined.indexOf(text[key], at + 1)
    ) {
      const first = owners[at];
      const last = owners[at + text[key].length - 1];
      if (first !== last && owners[at - 1] === first) continue;
      const covered = Array.from(
        { length: last - first + 1 },
        (_, i) => first + i,
      );
      if (!covered.some((index) => used?.has(index))) return covered;
    }
  }
  return null;
}

/** Two tails of equal length that differ by one replaced letter or one swap of neighbours. */
function oneChange(a: string, b: string): boolean {
  if (a.slice(1) === b.slice(1)) return true;
  return a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2);
}

/** Edit distance of at most one (insert, delete, replace, swap of neighbours). */
function withinOneEdit(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length - short.length > 1) return false;
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  return short.length === long.length
    ? oneChange(short.slice(i), long.slice(i))
    : short.slice(i) === long.slice(i + 1);
}

function isTypoOf(word: string, token: string): boolean {
  if (word.length < MIN_TYPO_WORD_LENGTH || /\p{N}/u.test(word)) return false;
  return withinOneEdit(word, token);
}

/**
 * The segments of a value that a word takes: the word as written, or each of its parts in its own segment (digit groups in order).
 * With `similar`, a part may be one edit away from a segment.
 */
function claim(
  word: SearchWord,
  value: string,
  used: Set<number>,
  similar: boolean,
): number[] | null {
  const segments = segmentsOf(value);
  const whole = runOf(segments, word, used);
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

/** Every word somewhere in the values, each on segments of its own. Long words choose first. */
function matchesWords(
  words: SearchWord[],
  values: string[],
  similar: boolean,
): boolean {
  const taken = new Map<number, Set<number>>();
  return [...words]
    .sort((a, b) => b.plain.length - a.plain.length)
    .every((word) =>
      values.some((value, position) => {
        const used = taken.get(position) ?? new Set<number>();
        const covered = claim(word, value, used, similar);
        if (!covered) return false;
        taken.set(position, new Set([...used, ...covered]));
        return true;
      }),
    );
}

function queryWords(search: string): SearchWord[] {
  return search.split(/\s+/).flatMap((word) => {
    const parts = word.split(SEPARATORS).filter(Boolean).map(formOf);
    return parts.length > 0 ? [{ ...formOf(word), parts }] : [];
  });
}

function matchesLiteral(
  search: string,
  words: SearchWord[],
  values: string[],
): boolean {
  const phrase = formOf(search);
  return (
    values.some((value) => runOf(segmentsOf(value), phrase) !== null) ||
    matchesWords(words, values, false)
  );
}

/**
 * cmdk filter over all supplier rows: 1 for a literal match, a low score for a similar one when no row in
 * `allValues` matches literally, otherwise 0.
 */
export function createVendorSearchFilter(allValues: string[][]) {
  return (_value: string, search: string, values: string[] = []): number => {
    const words = queryWords(search);
    if (words.length === 0) return 1;
    if (matchesLiteral(search, words, values)) return 1;
    if (allValues.some((other) => matchesLiteral(search, words, other)))
      return 0;
    return matchesWords(words, values, true) ? 0.5 : 0;
  };
}
