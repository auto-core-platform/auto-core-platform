import type { BankTransaction, Prisma } from '@prisma/client';

export const BANK_MATCH_REASON = {
  AMOUNT_EXACT: 'AMOUNT_EXACT',
  INVOICE_NO_IN_REFERENCE: 'INVOICE_NO_IN_REFERENCE',
  // AUT-4600: the bank of a financed vehicle sale names its contract.
  CONTRACT_NO_IN_REFERENCE: 'CONTRACT_NO_IN_REFERENCE',
  IBAN_SEEN_BEFORE: 'IBAN_SEEN_BEFORE',
  NAME_SIMILAR: 'NAME_SIMILAR',
  // AUT-2914: debits against incoming bills.
  IBAN_MATCHES_VENDOR: 'IBAN_MATCHES_VENDOR',
  SKONTO_AMOUNT: 'SKONTO_AMOUNT',
  PAYMENT_ALREADY_RECORDED: 'PAYMENT_ALREADY_RECORDED',
} as const;

export type ReasonCode =
  (typeof BANK_MATCH_REASON)[keyof typeof BANK_MATCH_REASON];
export type MatchReason = { code: ReasonCode; value: string };
type Candidate = {
  number: string;
  name: string;
  outstanding: Prisma.Decimal;
  contractNumber?: string | null;
};
type TransferEvidence = Pick<
  BankTransaction,
  'reference_text' | 'remitter_name' | 'remitter_iban_last4'
> & { availableAmount: Prisma.Decimal };

const WEIGHTS: Record<ReasonCode, number> = {
  AMOUNT_EXACT: 20,
  INVOICE_NO_IN_REFERENCE: 60,
  CONTRACT_NO_IN_REFERENCE: 60,
  IBAN_SEEN_BEFORE: 15,
  NAME_SIMILAR: 5,
  IBAN_MATCHES_VENDOR: 40,
  SKONTO_AMOUNT: 20,
  PAYMENT_ALREADY_RECORDED: 20,
};

export const BANK_MATCH_WEIGHTS = WEIGHTS;

export function normalizedName(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  )
    .sort()
    .join(' ');
}

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export function hasExactReference(reference: string, number: string): boolean {
  return new RegExp(
    `(?:^|[^\\p{L}\\p{N}/-])${escapeRegex(number)}(?:$|[^\\p{L}\\p{N}/-])`,
    'iu',
  ).test(reference);
}

const INVOICE_ALIASES = new Set(['re', 'rg', 'nr', 'rechnung', 'rechnungsnr']);

// Word directly before the first digit group (separators skipped); it may end in digits (GS2-).
function precedingWord(reference: string, index: number): string {
  const before = reference.slice(0, index).replace(/[\s.\-/:]+$/u, '');
  return (before.match(/\p{L}+\d*$/u)?.[0] ?? '').toLowerCase();
}

// Case, separators and an own/alias prefix are optional; the digit groups
// (e.g. year + running number) must match exactly without extra digits.
// A foreign prefix (VS-, SO-, GS-) is rejected: other documents share the
// same {YYYY}-NNNN shape.
export function hasInvoiceReference(
  reference: string,
  number: string,
): boolean {
  if (hasExactReference(reference, number)) return true;
  const groups = number.match(/\d+/gu) ?? [];
  if (groups.length < 2) return false;
  const ownPrefix = (number.match(/^\p{L}+/u)?.[0] ?? '').toLowerCase();
  const pattern = groups.map(escapeRegex).join('[\\s.\\-/]*');
  const matcher = new RegExp(`(?<!\\d)${pattern}(?!\\d)`, 'gu');
  for (const match of reference.matchAll(matcher)) {
    const word = precedingWord(reference, match.index);
    if (word === '' || word === ownPrefix || INVOICE_ALIASES.has(word)) {
      return true;
    }
  }
  return false;
}

export function scoreBankMatch(
  transfer: TransferEvidence,
  candidate: Candidate,
  knownIban: boolean,
) {
  const reasons: MatchReason[] = [];
  if (transfer.availableAmount.equals(candidate.outstanding)) {
    reasons.push({
      code: BANK_MATCH_REASON.AMOUNT_EXACT,
      value: transfer.availableAmount.toFixed(2),
    });
  }
  if (
    candidate.number &&
    hasInvoiceReference(transfer.reference_text ?? '', candidate.number)
  ) {
    reasons.push({
      code: BANK_MATCH_REASON.INVOICE_NO_IN_REFERENCE,
      value: candidate.number,
    });
  }
  if (
    candidate.contractNumber &&
    hasExactReference(transfer.reference_text ?? '', candidate.contractNumber)
  ) {
    reasons.push({
      code: BANK_MATCH_REASON.CONTRACT_NO_IN_REFERENCE,
      value: candidate.contractNumber,
    });
  }
  if (knownIban && transfer.remitter_iban_last4) {
    reasons.push({
      code: BANK_MATCH_REASON.IBAN_SEEN_BEFORE,
      value: transfer.remitter_iban_last4,
    });
  }
  if (
    candidate.name &&
    transfer.remitter_name &&
    normalizedName(candidate.name) === normalizedName(transfer.remitter_name)
  ) {
    reasons.push({
      code: BANK_MATCH_REASON.NAME_SIMILAR,
      value: candidate.name,
    });
  }
  return {
    score: reasons.reduce((score, reason) => score + WEIGHTS[reason.code], 0),
    reasons,
  };
}
