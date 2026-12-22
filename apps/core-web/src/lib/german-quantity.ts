/** "1.200" or "1.200,5": dots group thousands. A leading zero ("0.125") is never a group. */
const GROUPED = /^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/

/**
 * Typed quantity as a plain decimal ("1.200" -> "1200", "2,5" -> "2.5"). A dot that cannot group thousands stays a
 * decimal point ("2.5"). Unreadable text comes back unchanged, so the caller's validation still refuses it.
 */
export function normalizeGermanQuantity(text: string): string {
  const trimmed = text.trim()
  if (GROUPED.test(trimmed)) return trimmed.replace(/\./g, '').replace(',', '.')
  return /^-?\d+,\d+$/.test(trimmed) ? trimmed.replace(',', '.') : trimmed
}

/** Number of a typed German quantity; NaN when empty or unreadable. */
export function parseGermanQuantity(text: string): number {
  const normalized = normalizeGermanQuantity(text)
  return /^-?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : Number.NaN
}
