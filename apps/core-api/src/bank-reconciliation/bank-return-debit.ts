import type { BankTransaction } from '@prisma/client';
import type { BANK_RETURN_REASONS } from './bank-matching.dto.js';

/** Reason shown on the credit that a returned direct debit took back (no locale on the server). */
export const RETURN_IGNORE_REASON = 'Rücklastschrift / Direct debit return';

type ReturnReason = (typeof BANK_RETURN_REASONS)[number];

/** The credit a return debit may take back: a matched EUR credit of the same account and amount. */
export function isReturnTarget(
  debit: Pick<
    BankTransaction,
    'tenant_id' | 'legal_entity_id' | 'amount' | 'currency'
  >,
  original: Pick<
    BankTransaction,
    | 'tenant_id'
    | 'legal_entity_id'
    | 'amount'
    | 'currency'
    | 'is_credit'
    | 'status'
  >,
): boolean {
  return (
    original.is_credit &&
    original.status === 'MATCHED' &&
    original.tenant_id === debit.tenant_id &&
    original.legal_entity_id === debit.legal_entity_id &&
    original.currency === debit.currency &&
    original.amount.equals(debit.amount)
  );
}

/** Same amount is the baseline; the invoice number in the text and the same payer IBAN raise the score. */
export function scoreReturnCandidate(
  debit: Pick<BankTransaction, 'reference_text' | 'remitter_iban_fingerprint'>,
  original: Pick<BankTransaction, 'remitter_iban_fingerprint'>,
  invoiceNumbers: readonly string[],
): { score: number; reasons: ReturnReason[] } {
  const text = (debit.reference_text ?? '').toLowerCase();
  const reasons: ReturnReason[] = [];
  let score = 1;
  if (invoiceNumbers.some((n) => n && text.includes(n.toLowerCase()))) {
    reasons.push('INVOICE_REFERENCE');
    score += 4;
  }
  if (
    debit.remitter_iban_fingerprint &&
    debit.remitter_iban_fingerprint === original.remitter_iban_fingerprint
  ) {
    reasons.push('SAME_IBAN');
    score += 2;
  }
  reasons.push('SAME_AMOUNT');
  return { score, reasons };
}
