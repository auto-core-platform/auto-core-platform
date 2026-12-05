const DECIMAL_PATTERN = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/

/** Parses a user-typed decimal with comma or dot ("7", "7,5", "7.5"). Returns null for empty or malformed text. */
export function parseDecimalInput(value: string): number | null {
  const trimmed = value.trim()
  if (!DECIMAL_PATTERN.test(trimmed)) return null
  const parsed = Number(trimmed.replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}
