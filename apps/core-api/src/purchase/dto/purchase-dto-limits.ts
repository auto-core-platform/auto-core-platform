/** Longest supplier bill number (also indexed for the bill search). */
export const PURCHASE_INVOICE_NUMBER_MAX_LENGTH = 64;
/** Longest free text of a bill line. */
export const PURCHASE_INVOICE_LINE_DESCRIPTION_MAX_LENGTH = 500;

/** Own code (top-level `code` and field issue) of a purchase text that is too long. */
export const PURCHASE_FIELD_TOO_LONG_CONTEXT = {
  context: {
    summary: 'PURCHASE_FIELD_TOO_LONG',
    code: 'PURCHASE_FIELD_TOO_LONG',
  },
} as const;

/** `@ArrayMinSize(1)` option: an empty list reports this own code. */
export function itemsRequiredContext(code: string) {
  return { context: { summary: code, code } } as const;
}
