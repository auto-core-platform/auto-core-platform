/**
 * Supplier picker search (AUT-3296). Same rules as the order list and Strg+K
 * (`core-api/src/purchase/purchase-order-search-match.ts`): separators, case, accents and word order do not matter,
 * one typo is forgiven in words, and similar hits show only when nothing matches literally.
 */
const MIN_TYPO_WORD_LENGTH = 4

const EXTRA_FOLDS: Record<string, string> = { ß: 'ss', ẞ: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', ħ: 'h', ı: 'i', þ: 'th' }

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

const includes = (value: string, part: SearchForm): boolean => {
  const text = formOf(value)
  return text.folded.includes(part.folded) || text.plain.includes(part.plain)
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

function isTypoOf(word: string, value: string): boolean {
  if (word.length < MIN_TYPO_WORD_LENGTH || /\p{N}/u.test(word)) return false
  return fold(value)
    .split(/[^\p{L}\p{N}]+/u)
    .some((token) => token !== '' && withinOneEdit(word, token))
}

/** The word as written, or all its parts inside the same value. */
const containsWord = (word: SearchWord, value: string) => includes(value, word) || word.parts.every((part) => includes(value, part))

const resemblesWord = (word: SearchWord, value: string) =>
  containsWord(word, value) || word.parts.every((part) => includes(value, part) || isTypoOf(part.folded, value))

function queryWords(search: string): SearchWord[] {
  return search.split(/\s+/).flatMap((word) => {
    const parts = word
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter(Boolean)
      .map(formOf)
    return parts.length > 0 ? [{ ...formOf(word), parts }] : []
  })
}

function matchesLiteral(search: string, words: SearchWord[], values: string[]): boolean {
  const phrase = formOf(search)
  return (
    values.some((value) => includes(value, phrase)) || words.every((word) => values.some((value) => containsWord(word, value)))
  )
}

/**
 * cmdk filter over all supplier rows: 1 for a literal match, a low score for a similar one when no row in
 * `allValues` matches literally, otherwise 0.
 */
export function createVendorSearchFilter(allValues: string[][]) {
  return (_value: string, search: string, values: string[] = []): number => {
    const words = queryWords(search)
    if (words.length === 0) return 1
    if (matchesLiteral(search, words, values)) return 1
    if (allValues.some((other) => matchesLiteral(search, words, other))) return 0
    const similar = words.every((word) => values.some((value) => resemblesWord(word, value)))
    return similar ? 0.5 : 0
  }
}
