/** Lowercase and strip everything but letters and digits, so "W 7741 UA", "w-7741-ua" and "W7741UA" compare equal. */
export function compactSearchText(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/**
 * Client-side list search: the whole query matches a single field ignoring spaces, hyphens and case
 * (plates, order numbers, VINs), or every whitespace-separated word matches somewhere in the fields (AND).
 */
export function matchesSearchFields(fields: readonly string[], query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const compactQuery = compactSearchText(query)
  const compactFields = fields.map(compactSearchText)
  if (compactQuery && compactFields.some((field) => field.includes(compactQuery))) return true
  const haystack = fields.join(' ').toLowerCase()
  const compactHaystack = compactFields.join(' ')
  return words.every((word) => {
    const compactWord = compactSearchText(word)
    return haystack.includes(word) || (compactWord !== '' && compactHaystack.includes(compactWord))
  })
}
