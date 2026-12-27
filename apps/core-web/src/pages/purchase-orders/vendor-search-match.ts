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

const compact = (value: string) => fold(value).replace(/[^\p{L}\p{N}]/gu, '')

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

const containsWord = (word: string, value: string) => compact(value).includes(word)

function queryWords(search: string): string[] {
  return search.split(/\s+/).map(compact).filter(Boolean)
}

function matchesLiteral(words: string[], values: string[]): boolean {
  const phrase = words.join('')
  return (
    values.some((value) => containsWord(phrase, value)) || words.every((word) => values.some((value) => containsWord(word, value)))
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
    if (matchesLiteral(words, values)) return 1
    if (allValues.some((other) => matchesLiteral(words, other))) return 0
    const similar = words.every((word) => values.some((value) => containsWord(word, value) || isTypoOf(word, value)))
    return similar ? 0.5 : 0
  }
}
