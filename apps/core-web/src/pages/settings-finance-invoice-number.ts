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

export type InvoiceFieldState = {
  prefixIssue: InvoicePrefixIssue | null
  /** Translation key of the client-side prefix problem; only once the user tried to save. */
  prefixErrorKey: 'finance.invoicing.prefixEmpty' | 'finance.invoicing.prefixInvalid' | null
  nextNumberInvalid: boolean
  /** Next invoice number as it will be issued; null while an input or the API rejects it. */
  preview: string | null
}

export function invoiceFieldState(input: {
  prefix: string
  nextNumber: number
  showErrors: boolean
  hasNextNumberServerError: boolean
}): InvoiceFieldState {
  const prefixIssue = invoicePrefixIssue(input.prefix)
  // Also catches NaN: the field holds no whole number.
  const nextNumberInvalid = !(input.nextNumber >= 1)
  const issueKey = prefixIssue === 'empty' ? 'finance.invoicing.prefixEmpty' : 'finance.invoicing.prefixInvalid'
  return {
    prefixIssue,
    prefixErrorKey: input.showErrors && prefixIssue ? issueKey : null,
    nextNumberInvalid,
    preview:
      prefixIssue || nextNumberInvalid || input.hasNextNumberServerError
        ? null
        : previewInvoiceNumber(input.prefix, input.nextNumber),
  }
}

/** PATCH body: only what differs from the loaded settings (AUT-3467); a lock date alone leaves the number series alone. */
export function financeSavePayload(
  form: { invoice_prefix: string; next_invoice_number: number; lock_date: string },
  initial: { invoice_prefix: string; next_invoice_number: number; lock_date: string },
) {
  const prefixChanged = form.invoice_prefix !== initial.invoice_prefix
  const nextNumberChanged = form.next_invoice_number !== initial.next_invoice_number
  const lockDateChanged = form.lock_date !== '' && form.lock_date !== initial.lock_date
  return {
    // The API reads the number against the prefix, so a changed number travels with its prefix.
    ...((prefixChanged || nextNumberChanged) && { invoice_prefix: form.invoice_prefix }),
    ...(nextNumberChanged && { next_invoice_number: form.next_invoice_number }),
    ...(lockDateChanged && { lock_date: form.lock_date }),
  }
}
