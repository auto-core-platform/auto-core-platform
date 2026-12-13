const MAX_ODOMETER = 9_999_999
const GROUPED = /^\d{1,3}(?:[.,\s]\d{3})+$/
const PLAIN = /^\d+$/

/** Whole kilometres from user text; grouping separators ("45.300", "45,300", "45 300") are allowed. */
export function parseOdometer(raw: string): { valid: boolean; value?: number } {
  const text = raw.trim()
  if (!text) return { valid: true }
  if (!PLAIN.test(text) && !GROUPED.test(text)) return { valid: false }
  const value = Number(text.replace(/\D/g, ''))
  return value > MAX_ODOMETER ? { valid: false } : { valid: true, value }
}

/** Digits with a thousands dot for display ("45300" -> "45.300"). */
export function formatOdometer(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

/** Prefill text from a workshop order's recorded km ("112.400"); empty when the order has none. */
export function orderOdometerText(order?: { odometer?: number | null }, grouped = true): string {
  const km = order?.odometer
  if (typeof km !== 'number' || km < 0) return ''
  return grouped ? formatOdometer(String(km)) : String(km)
}
