import type { BankSuggestion } from '@/api/useBankReconciliation'

export type BankSuggestionConfidence = 'SURE' | 'CHECK' | 'WEAK'

export type BankSuggestionAssessment = {
  confidence: BankSuggestionConfidence
  /** Reference text names other invoice numbers but not the suggested one. */
  hasReferenceConflict: boolean
}

const DOCUMENT_NUMBER_PATTERN = /([A-Z]{1,5})-\d{4}-\d{3,}/giu

/** Amount evidence: the open amount, the amount less Skonto, or a payment already recorded by hand (debits). */
const AMOUNT_REASONS = ['AMOUNT_EXACT', 'SKONTO_AMOUNT', 'PAYMENT_ALREADY_RECORDED']
const SUPPORTING_REASONS = [
  'NAME_SIMILAR',
  'IBAN_SEEN_BEFORE',
  'IBAN_MATCHES_VENDOR',
  'PLATE_IN_REFERENCE',
  'ORDER_NO_IN_REFERENCE',
]

function hasReason(suggestion: BankSuggestion, code: string): boolean {
  return suggestion.reasons.some((reason) => reason.code === code)
}

/**
 * A token only conflicts when it has the same number prefix as the suggested invoice
 * (e.g. RE-); other documents (work order, vehicle sale, ...) use their own prefixes.
 * Naming the suggested invoice too is no conflict: literally, or (`ownNamed`) in any spelling
 * the backend accepted (INVOICE_NO_IN_REFERENCE, e.g. "RE 2026 0021").
 */
export function findOtherInvoiceNumber(
  referenceText: string | null | undefined,
  invoiceNumber: string,
  ownNamed = false,
): string | null {
  if (ownNamed) return null
  const ownPrefix = new RegExp(DOCUMENT_NUMBER_PATTERN.source, 'iu').exec(invoiceNumber)?.[1]
  if (!ownPrefix) return null
  const own = invoiceNumber.toLowerCase()
  const samePrefix = Array.from(referenceText?.matchAll(DOCUMENT_NUMBER_PATTERN) ?? []).filter(
    ([, prefix]) => prefix.toUpperCase() === ownPrefix.toUpperCase(),
  )
  // The suggested invoice is named too: other numbers are additional, not contradicting.
  if (samePrefix.some(([number]) => number.toLowerCase() === own)) return null
  const other = samePrefix[0]
  return other?.[0] ?? null
}

export function assessBankSuggestion(
  suggestion: BankSuggestion,
  referenceText: string | null | undefined,
): BankSuggestionAssessment {
  const hasReferenceConflict = findOtherInvoiceNumber(
      referenceText,
      suggestion.invoiceNumber,
      hasReason(suggestion, 'INVOICE_NO_IN_REFERENCE'),
    ) !== null
  if (hasReferenceConflict) return { confidence: 'WEAK', hasReferenceConflict }
  // The contract number names one sale as surely as the invoice number does (AUT-4600).
  if (['INVOICE_NO_IN_REFERENCE', 'CONTRACT_NO_IN_REFERENCE'].some((code) => hasReason(suggestion, code))) {
    return { confidence: 'SURE', hasReferenceConflict }
  }
  // A short number that several years share always needs a look (AUT-2937).
  if (hasReason(suggestion, 'INVOICE_NO_AMBIGUOUS')) return { confidence: 'CHECK', hasReferenceConflict }
  const supported = SUPPORTING_REASONS.some((code) => hasReason(suggestion, code))
  if (AMOUNT_REASONS.some((code) => hasReason(suggestion, code)) && supported) return { confidence: 'CHECK', hasReferenceConflict }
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

/** How many suggestions share the top score; 0 when one is clearly best (the list is sorted by score). */
export function countTiedTopSuggestions(suggestions: readonly BankSuggestion[]): number {
  const tied = suggestions.filter((suggestion) => suggestion.score === suggestions[0].score).length
  return tied > 1 ? tied : 0
}
