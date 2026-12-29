/** Legal forms that are unambiguous in any spelling of upper and lower case. */
const ANY_CASE = new Set(['gmbh', 'gesmbh', 'ges.m.b.h', 'mbh', 'm.b.h', 'e.u', 'e.k', 'ohg', 'gesbr', 'gbr', 'ltd', 'limited', 'llc', 'inc'])

/** Short forms that could also be a word or name part, so they count only as written officially. */
const EXACT_CASE = new Set(['AG', 'KG', 'OG', 'SE', 'UG', 'KEG', 'OEG', 'eU', 'eG'])

/** AUT-3808: true when one whole word of the name is a legal form ("Elektro Huber GmbH", not "Agnes Kager"). */
export function hasLegalForm(name: string): boolean {
  return name
    .split(/[\s,;()/&+-]+/)
    .map((word) => word.replace(/\.+$/, ''))
    .some((word) => EXACT_CASE.has(word) || ANY_CASE.has(word.toLowerCase()))
}
