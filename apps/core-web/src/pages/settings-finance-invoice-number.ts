const YEAR_PLACEHOLDER = '{YYYY}'
const PREFIX_MAX_LENGTH = 20
const PREFIX_LITERAL_PATTERN = /^[A-Za-z0-9\-_/.]*$/

export type InvoicePrefixIssue = 'empty' | 'invalid'

/** Mirrors the API rule: non-empty after trim, max 20 characters, letters, digits and `- _ / .` besides `{YYYY}`. */
export function invoicePrefixIssue(prefix: string): InvoicePrefixIssue | null {
  const trimmed = prefix.trim()
  if (trimmed.length === 0) return 'empty'
  const literal = trimmed.replaceAll(YEAR_PLACEHOLDER, '')
  if (trimmed.length > PREFIX_MAX_LENGTH || !PREFIX_LITERAL_PATTERN.test(literal)) return 'invalid'
  return null
}

/** Next invoice number as the API will format it: `{YYYY}` replaced by the current year, number padded to 4 digits. */
export function previewInvoiceNumber(prefix: string, nextNumber: number, now: Date = new Date()): string {
  const resolved = prefix.trim().replaceAll(YEAR_PLACEHOLDER, String(now.getFullYear()))
  return `${resolved}${String(nextNumber).padStart(4, '0')}`
}
