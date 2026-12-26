import { VehicleSaleFinancingKind } from '@prisma/client';
import { hasExactReference, normalizedName } from './bank-match-score.js';

type LoanFacts = {
  kind: VehicleSaleFinancingKind;
  bank_name: string | null;
  contract_number: string | null;
};

/** Every word of the bank's name stands in the payer's name. */
function isPayer(remitter: string | null, bank: string | null): boolean {
  if (!remitter || !bank) return false;
  const words = new Set(normalizedName(remitter).split(' '));
  const wanted = normalizedName(bank).split(' ').filter(Boolean);
  return wanted.length > 0 && wanted.every((word) => words.has(word));
}

/**
 * AUT-4600: whether a statement line is the bank's payment of a loan: it names the loan contract, or the payer
 * is the bank. Such a payment settles the bank's part of the invoice, every other one the customer's.
 */
export function isFinancerTransfer(
  financing: LoanFacts | null | undefined,
  transfer: { reference_text: string | null; remitter_name: string | null },
): boolean {
  if (financing?.kind !== VehicleSaleFinancingKind.LOAN) return false;
  const { contract_number, bank_name } = financing;
  return (
    Boolean(
      contract_number &&
      hasExactReference(transfer.reference_text ?? '', contract_number),
    ) || isPayer(transfer.remitter_name, bank_name)
  );
}
