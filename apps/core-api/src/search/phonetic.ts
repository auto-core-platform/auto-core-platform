/**
 * Kölner Phonetik and search-text folding (AUT-1250).
 *
 * Mirrors the SQL functions `acp_search_fold`, `acp_cologne_phonetic` and `acp_phonetic_codes` of migration
 * `aut1250_phonetic_name_search`, which the DB triggers use to keep `customers.search_key` / `phonetic_codes` (and the
 * phonetic codes of vendors and employees) in sync. Query side and stored side must fold identically.
 */

/** Letters PostgreSQL `unaccent` maps that Unicode NFD does not decompose (stroke letters, ligatures, ß). */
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
};
const EXTRA_FOLD_RE = new RegExp(`[${Object.keys(EXTRA_FOLDS).join('')}]`, 'g');

/**
 * lower case, ß→ss, accents and umlauts removed, then ae/oe/ue folded to a/o/u so "Groessmann" equals "Größmann"
 * and "Grossmann". Applied to the stored text and to the search term alike.
 */
export function foldSearchText(value: string): string {
  const base = value
    .toLowerCase()
    .replace(EXTRA_FOLD_RE, (char) => EXTRA_FOLDS[char])
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  return base.replace(/([aou])e/g, '$1');
}

const FIXED_CODES: Record<string, string> = {
  ...Object.fromEntries([...'aeijouy'].map((letter) => [letter, '0'])),
  h: '',
  b: '1',
  f: '3',
  v: '3',
  w: '3',
  g: '4',
  k: '4',
  q: '4',
  l: '5',
  m: '6',
  n: '6',
  r: '7',
  s: '8',
  z: '8',
};

/** Codes that depend on the neighbouring letters: P, D/T, C and X. */
const CONTEXT_CODES = new Map<string, (prev: string, next: string) => string>([
  ['p', (_prev, next) => (next === 'h' ? '3' : '1')],
  ['d', (_prev, next) => (isOneOf(next, 'csz') ? '8' : '2')],
  ['t', (_prev, next) => (isOneOf(next, 'csz') ? '8' : '2')],
  ['c', codeOfC],
  ['x', (prev) => (isOneOf(prev, 'ckq') ? '8' : '48')],
]);

function isOneOf(letter: string, set: string): boolean {
  return letter !== '' && set.includes(letter);
}

function codeOfC(prev: string, next: string): string {
  if (prev === '') return isOneOf(next, 'ahklqorux') ? '4' : '8';
  if (isOneOf(prev, 'sz')) return '8';
  return isOneOf(next, 'ahkoqux') ? '4' : '8';
}

function codeOfLetter(letter: string, prev: string, next: string): string {
  return CONTEXT_CODES.get(letter)?.(prev, next) ?? FIXED_CODES[letter] ?? '';
}

/** Kölner Phonetik code of one word (letters only after folding), `''` when it has no letters. */
export function colognePhonetic(word: string): string {
  const letters = foldSearchText(word).replace(/[^a-z]/g, '');
  const raw = Array.from(letters, (letter, i) =>
    codeOfLetter(letter, letters[i - 1] ?? '', letters[i + 1] ?? ''),
  ).join('');
  const collapsed = raw.replace(/(.)\1+/g, '$1');
  return collapsed.slice(0, 1) + collapsed.slice(1).replace(/0/g, '');
}

/** Distinct phonetic codes of every word in the texts (what the DB stores in `phonetic_codes`). */
export function phoneticCodes(texts: (string | null | undefined)[]): string[] {
  const codes = new Set<string>();
  for (const text of texts) {
    for (const word of foldSearchText(text ?? '').split(/[^a-z]+/)) {
      const code = word && colognePhonetic(word);
      if (code) codes.add(code);
    }
  }
  return [...codes];
}

/** Shortest search word and code that may match phonetically; shorter input is too ambiguous. */
const MIN_PHONETIC_WORD_LENGTH = 3;
const MIN_PHONETIC_CODE_LENGTH = 2;

/** Codes of the search words that are specific enough for a phonetic lookup. */
export function phoneticSearchCodes(terms: string[]): string[] {
  return terms
    .filter((term) => term.length >= MIN_PHONETIC_WORD_LENGTH)
    .map(colognePhonetic)
    .filter((code) => code.length >= MIN_PHONETIC_CODE_LENGTH);
}
