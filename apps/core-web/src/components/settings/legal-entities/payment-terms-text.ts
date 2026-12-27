const DAYS_PLACEHOLDER = /\{(?:tage|days)\}/i
const DAY_COUNTS = /(\d+)[\s-]*(?:(?:kalender|werk)?t(?:age?n?|ägig\w*)|(?:calendar |business )?days?)(?![a-zäöü])/gi

/**
 * AUT-3404: the day count an own payment text names although the payment term differs; null when it matches.
 * A text with the placeholder, or one that also names the term (e.g. next to a Skonto period), matches.
 */
export function conflictingDayCount(text: string, termDays: string): number | null {
  const term = termDays.trim()
  if (!/^\d+$/.test(term) || DAYS_PLACEHOLDER.test(text)) return null
  const named = Array.from(text.matchAll(DAY_COUNTS), (match) => Number(match[1]))
  if (named.length === 0 || named.includes(Number(term))) return null
  return named[0] ?? null
}
