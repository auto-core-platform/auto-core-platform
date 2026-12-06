import type { BankSuggestion } from '@/api/useBankReconciliation'

export type BankSuggestionConfidence = 'SURE' | 'CHECK' | 'WEAK'

export type BankSuggestionAssessment = {
  confidence: BankSuggestionConfidence
  /** Reference text names an invoice number other than the suggested one. */
  hasReferenceConflict: boolean
}

const DOCUMENT_NUMBER_PATTERN = /([A-Z]{1,5})-\d{4}-\d{3,}/giu

function hasReason(suggestion: BankSuggestion, code: string): boolean {
  return suggestion.reasons.some((reason) => reason.code === code)
}

/**
 * A token only conflicts when it has the same number prefix as the suggested invoice
 * (e.g. RE-); other documents (work order, vehicle sale, ...) use their own prefixes.
 */
export function findOtherInvoiceNumber(
  referenceText: string | null | undefined,
  invoiceNumber: string,
): string | null {
  const ownPrefix = new RegExp(DOCUMENT_NUMBER_PATTERN.source, 'iu').exec(invoiceNumber)?.[1]
  if (!ownPrefix) return null
  const own = invoiceNumber.toLowerCase()
  const other = Array.from(referenceText?.matchAll(DOCUMENT_NUMBER_PATTERN) ?? []).find(
    ([number, prefix]) =>
      number.toLowerCase() !== own && prefix.toUpperCase() === ownPrefix.toUpperCase(),
  )
  return other?.[0] ?? null
}

export function assessBankSuggestion(
  suggestion: BankSuggestion,
  referenceText: string | null | undefined,
): BankSuggestionAssessment {
  const hasReferenceConflict = findOtherInvoiceNumber(referenceText, suggestion.invoiceNumber) !== null
  if (hasReferenceConflict) return { confidence: 'WEAK', hasReferenceConflict }
  if (hasReason(suggestion, 'INVOICE_NO_IN_REFERENCE')) return { confidence: 'SURE', hasReferenceConflict }
  const supported = hasReason(suggestion, 'NAME_SIMILAR') || hasReason(suggestion, 'IBAN_SEEN_BEFORE')
  if (hasReason(suggestion, 'AMOUNT_EXACT') && supported) return { confidence: 'CHECK', hasReferenceConflict }
  return { confidence: 'WEAK', hasReferenceConflict }
}

/** Enter may only confirm sure/check suggestions, or a weak one the user picked explicitly. */
export function canConfirmWithEnter(
  assessment: BankSuggestionAssessment | null,
  isExplicit: boolean,
): boolean {
  if (!assessment) return false
  return assessment.confidence !== 'WEAK' || isExplicit
}
