const YEAR_PLACEHOLDER = '{YYYY}'
const PREFIX_MAX_LENGTH = 20
/** Mirrors the API limit for the next number. */
export const MAX_NEXT_INVOICE_NUMBER = 999_999_999
/** Skipping more numbers than this needs a confirmation. */
const UNCONFIRMED_SKIP_LIMIT = 100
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

/** Numbers left out when the next number goes from `from` to `to`; null when no confirmation is needed. */
export function invoiceNumberJump(from: number, to: number): { from: number; to: number; skipped: number } | null {
  const skipped = to - from
  return skipped > UNCONFIRMED_SKIP_LIMIT ? { from, to, skipped } : null
}

export type InvoiceFieldState = {
  prefixIssue: InvoicePrefixIssue | null
  /** Translation key of the client-side prefix problem; only once the user tried to save. */
  prefixErrorKey: 'finance.invoicing.prefixEmpty' | 'finance.invoicing.prefixInvalid' | null
  nextNumberInvalid: boolean
  /** Translation key of the client-side number problem; only once the user tried to save. */
  nextNumberErrorKey:
    | 'finance.invoicing.nextNumberInvalid'
    | 'finance.invoicing.nextNumberTooHigh'
    | 'common:inputErrors.integer'
    | null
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
  const tooHigh = input.nextNumber > MAX_NEXT_INVOICE_NUMBER
  // `!(>= 1)` also catches NaN: the field holds no whole number.
  const nextNumberInvalid = !(input.nextNumber >= 1) || tooHigh
  const belowKey = Number.isNaN(input.nextNumber) ? 'common:inputErrors.integer' : 'finance.invoicing.nextNumberInvalid'
  const numberKey = tooHigh ? 'finance.invoicing.nextNumberTooHigh' : belowKey
  const issueKey = prefixIssue === 'empty' ? 'finance.invoicing.prefixEmpty' : 'finance.invoicing.prefixInvalid'
  return {
    prefixIssue,
    prefixErrorKey: input.showErrors && prefixIssue ? issueKey : null,
    nextNumberInvalid,
    nextNumberErrorKey: input.showErrors && nextNumberInvalid ? numberKey : null,
    preview:
      prefixIssue || nextNumberInvalid || input.hasNextNumberServerError
        ? null
        : previewInvoiceNumber(input.prefix, input.nextNumber),
  }
}

/**
 * PATCH body: only what differs from the loaded settings (AUT-3467); a lock date alone leaves the number series alone.
 * Prefix and number travel together: the API checks the number the user sees in the field and preview (AUT-3468).
 */
export function financeSavePayload(
  form: { invoice_prefix: string; next_invoice_number: number; lock_date: string },
  initial: { invoice_prefix: string; next_invoice_number: number; lock_date: string },
) {
  const seriesChanged =
    form.invoice_prefix !== initial.invoice_prefix || form.next_invoice_number !== initial.next_invoice_number
  const lockDateChanged = form.lock_date !== '' && form.lock_date !== initial.lock_date
  return {
    ...(seriesChanged && { invoice_prefix: form.invoice_prefix, next_invoice_number: form.next_invoice_number }),
    ...(lockDateChanged && { lock_date: form.lock_date }),
  }
}
