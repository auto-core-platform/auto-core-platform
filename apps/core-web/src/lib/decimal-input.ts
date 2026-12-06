const DECIMAL_PATTERN = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/

/** Parses a user-typed decimal with comma or dot ("7", "7,5", "7.5"). Returns null for empty or malformed text. */
export function parseDecimalInput(value: string): number | null {
  const trimmed = value.trim()
  if (!DECIMAL_PATTERN.test(trimmed)) return null
  const parsed = Number(trimmed.replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Normalizes a user-typed decimal ("0,5", ".5", "5.") to the API string format ("0.5", "0.5", "5").
 * Text that is not a valid decimal is returned trimmed so the caller's validation still decides.
 */
export function toApiDecimalString(value: string): string {
  const trimmed = value.trim()
  if (!DECIMAL_PATTERN.test(trimmed)) return trimmed
  const dotted = trimmed.replace(',', '.')
  const sign = dotted.startsWith('-') ? '-' : ''
  const unsigned = dotted.replace(/^[+-]/, '')
  const [int = '', frac = ''] = unsigned.split('.')
  return `${sign}${int || '0'}${frac ? `.${frac}` : ''}`
}
