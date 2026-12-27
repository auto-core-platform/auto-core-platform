/**
 * Supplier picker search (AUT-3296). Same rules as the order list and Strg+K
 * (`core-api/src/purchase/purchase-order-search-match.ts`): separators, case, accents and word order do not matter,
 * one typo is forgiven in words, and similar hits show only when nothing matches literally.
 */
const MIN_TYPO_WORD_LENGTH = 4

const EXTRA_FOLDS: Record<string, string> = {
  ß: 'ss',
  ẞ: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  ł: 'l',
  ħ: 'h',
  ı: 'i',
  þ: 'th',
}

function fold(value: string): string {
  return value
    .toLowerCase()
    .replace(/[ßẞæœøđðłħıþ]/g, (char) => EXTRA_FOLDS[char])
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .replace(/([aou])e/g, '$1')
}

/**
 * A text without separators, with and without the umlaut spellings folded: folding alone would turn "DOE123" into
 * "do123" but leave "DO-E 123" as "doe123", so a hit in either form counts.
 */
type SearchForm = { folded: string; plain: string }

/** The word split at its separators is in `parts` ("KD-55": "kd", "55"). */
type SearchWord = SearchForm & { parts: SearchForm[] }

const formOf = (value: string): SearchForm => ({
  folded: fold(value).replace(/[^\p{L}\p{N}]/gu, ''),
  plain: value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}]/gu, ''),
})

const SEPARATORS = /[^\p{L}\p{M}\p{N}]+/u

/** A value cut at its separators ("KD-55" is "kd", "55"), with each form joined once. */
type ValueIndex = { segments: SearchForm[]; joined: SearchForm; owners: Record<keyof SearchForm, number[]> }

function indexValue(value: string): ValueIndex {
  const segments = value.split(SEPARATORS).filter(Boolean).map(formOf)
  const join = (key: keyof SearchForm) => segments.map((segment) => segment[key]).join('')
  const owners = (key: keyof SearchForm) => segments.flatMap((segment, i) => Array<number>(segment[key].length).fill(i))
  return {
    segments,
    joined: { folded: join('folded'), plain: join('plain') },
    owners: { folded: owners('folded'), plain: owners('plain') },
  }
}

/**
 * The segments a text covers without separators: it lies inside one segment or starts where a segment starts, so
 * "0260" is not found in "2026-0261". Null when it is not there or a segment already serves another number.
 */
function runOf({ joined, owners }: ValueIndex, text: SearchForm, used?: Set<number>): number[] | null {
  for (const key of ['folded', 'plain'] as const) {
    for (let at = joined[key].indexOf(text[key]); at >= 0 && at < joined[key].length; at = joined[key].indexOf(text[key], at + 1)) {
      const first = owners[key][at]
      const last = owners[key][at + text[key].length - 1]
      if (first !== last && owners[key][at - 1] === first) continue
      const covered = Array.from({ length: last - first + 1 }, (_, i) => first + i)
      if (!covered.some((index) => used?.has(index))) return covered
    }
  }
  return null
}

/** Two tails of equal length that differ by one replaced letter or one swap of neighbours. */
function oneChange(a: string, b: string): boolean {
  if (a.slice(1) === b.slice(1)) return true
  return a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2)
}

/** Edit distance of at most one (insert, delete, replace, swap of neighbours). */
function withinOneEdit(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (long.length - short.length > 1) return false
  let i = 0
  while (i < short.length && short[i] === long[i]) i++
  return short.length === long.length ? oneChange(short.slice(i), long.slice(i)) : short.slice(i) === long.slice(i + 1)
}

function isTypoOf(word: string, token: string): boolean {
  if (word.length < MIN_TYPO_WORD_LENGTH || /\p{N}/u.test(word)) return false
  return withinOneEdit(word, token)
}

/**
 * The segments of a value that a word takes: the word as written, or each of its parts in its own segment (digit groups in order).
 * With `similar`, a part may be one edit away from a segment.
 */
function claim(word: SearchWord, index: ValueIndex, used: Set<number>, similar: boolean): number[] | null {
  const { segments } = index
  const whole = runOf(index, word, used)
  if (whole) return whole
  const taken: number[] = []
  // The groups of a number keep their order; name parts ("Parts-Hella") may come in any.
  const inOrder = word.parts.some((part) => /\p{N}/u.test(part.plain))
  for (const part of word.parts) {
    const from = inOrder ? (taken.at(-1) ?? -1) + 1 : 0
    const next = segments.findIndex(
      (segment, index) =>
        index >= from &&
        !used.has(index) &&
        !taken.includes(index) &&
        (segment.folded.includes(part.folded) || segment.plain.includes(part.plain) || (similar && isTypoOf(part.folded, segment.folded))),
    )
    if (next < 0) return null
    taken.push(next)
  }
  return taken
}

/** Every word somewhere in the values, no two numbers on the same segment. Long words choose first. */
function matchesWords(words: SearchWord[], values: ValueIndex[], similar: boolean): boolean {
  const taken = new Map<ValueIndex, Set<number>>()
  return [...words]
    .sort((a, b) => b.plain.length - a.plain.length)
    .every((word) => {
      // Only numbers hold a segment: "Öl Filter" both lie in "Ölfilter".
      const number = /\p{N}/u.test(word.plain)
      return values.some((value) => {
        const used = (number && taken.get(value)) || new Set<number>()
        const covered = claim(word, value, used, similar)
        if (!covered) return false
        if (number) taken.set(value, new Set([...used, ...covered]))
        return true
      })
    })
}

function queryWords(search: string): SearchWord[] {
  return search.split(/\s+/).flatMap((word) => {
    const parts = word.split(SEPARATORS).filter(Boolean).map(formOf)
    return parts.length > 0 ? [{ ...formOf(word), parts }] : []
  })
}

function matchesLiteral(search: string, words: SearchWord[], values: ValueIndex[]): boolean {
  const phrase = formOf(search)
  return values.some((value) => runOf(value, phrase) !== null) || matchesWords(words, values, false)
}

/**
 * cmdk filter over all supplier rows: 1 for a literal match, a low score for a similar one when no row in
 * `allValues` matches literally, otherwise 0. cmdk calls it once per row, so each value is cut once and whether
 * any row matches literally is answered once per search text.
 */
export function createVendorSearchFilter(allValues: string[][]) {
  const cache = new Map<string, ValueIndex>()
  const indexOf = (value: string) => {
    const index = cache.get(value) ?? indexValue(value)
    cache.set(value, index)
    return index
  }
  let last: { search: string; anyLiteral: boolean } | undefined
  return (_value: string, search: string, values: string[] = []): number => {
    const words = queryWords(search)
    if (words.length === 0) return 1
    const row = values.map(indexOf)
    if (matchesLiteral(search, words, row)) return 1
    if (last?.search !== search) {
      last = { search, anyLiteral: allValues.some((other) => matchesLiteral(search, words, other.map(indexOf))) }
    }
    if (last.anyLiteral) return 0
    return matchesWords(words, row, true) ? 0.5 : 0
  }
}
