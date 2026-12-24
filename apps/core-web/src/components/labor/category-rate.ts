import { parseEuroInput } from '@/lib/euro-input'

/** Typed rate as a number ("1.200" = 1200); null when empty, undefined when unreadable (never guessed). */
export function readCategoryRate(text: string): number | null | undefined {
  if (!text.trim()) return null
  return parseEuroInput(text) ?? undefined
}

/** Stored rate as field text. Decimal comma, so it is never read back as a thousands dot. */
export function categoryRateToText(rate: number | null): string {
  return rate === null ? '' : String(rate).replace('.', ',')
}
