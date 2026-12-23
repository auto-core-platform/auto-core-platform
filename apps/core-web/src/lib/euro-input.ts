const GROUPED_INT = /^\d{1,3}(\.\d{3})+$/
const PLAIN_INT = /^\d+$/

/** Whole-euro part with optional German thousand dots ("1.250", "1250"), or null when malformed. */
function parseEuroInteger(raw: string): number | null {
  if (!GROUPED_INT.test(raw) && !PLAIN_INT.test(raw)) return null
  return Number(raw.replace(/\./g, ''))
}

/**
 * Parses an euro amount typed in German or English style into cents. "1.250", "1.250,00", "1250" and "25,5"
 * are read correctly; anything ambiguous or malformed is rejected (null), never silently misread.
 */
export function parseEuroToCents(raw: string): number | null {
  const text = raw.trim().replace(/\s/g, '')
  if (!text) return null
  const commaParts = text.split(',')
  if (commaParts.length > 2) return null
  const [intPart = '', comma] = commaParts
  let euros: number | null
  let decimals = ''
  if (comma !== undefined) {
    euros = parseEuroInteger(intPart)
    decimals = comma
  } else if (text.includes('.') && !GROUPED_INT.test(text)) {
    // A single dot with 1-2 digits after it is an English decimal point ("39.5").
    const dotParts = text.split('.')
    if (dotParts.length !== 2) return null
    euros = parseEuroInteger(dotParts[0] ?? '')
    decimals = dotParts[1] ?? ''
  } else {
    euros = parseEuroInteger(text)
  }
  if (euros == null || !/^\d{0,2}$/.test(decimals)) return null
  return euros * 100 + Number(decimals.padEnd(2, '0'))
}

/** Euro amount typed in German or English style as a number ("1.200" = 1200), or null when malformed. */
export function parseEuroInput(raw: string): number | null {
  const cents = parseEuroToCents(raw)
  return cents === null ? null : cents / 100
}

const ENGLISH_AMOUNT = /^(\d{1,3}(,\d{3})+|\d+)(\.\d{0,2})?$/

/**
 * Amount typed in the format of the UI language. German reads as `parseEuroInput` ("1.500" = 1500);
 * English reads "1,500.50" = 1500.5 and rejects German writing instead of misreading it.
 */
export function parseLocalizedAmount(raw: string, language: string): number | null {
  if (!language.startsWith('en')) return parseEuroInput(raw)
  const text = raw.replace(/\s/g, '')
  return ENGLISH_AMOUNT.test(text) ? parseEuroInput(text.replace(/,/g, '')) : null
}

/** Whole number typed as "1200" or "1.200" (= 1200), or null when malformed. */
export function parseIntegerInput(raw: string): number | null {
  return parseEuroInteger(raw.trim())
}

/** Number behind a whole-number field: 0 when empty, NaN when unreadable. */
export function readInteger(text: string): number {
  return text.trim() ? (parseIntegerInput(text) ?? Number.NaN) : 0
}
