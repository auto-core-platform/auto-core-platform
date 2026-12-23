import { BANK_MATCH_REASON, type MatchReason } from './bank-match-score.js';

/** AUT-2924: how safe the best suggestion of an open payment is. */
export const BANK_MATCH_QUALITIES = ['UNAMBIGUOUS', 'REVIEW', 'NONE'] as const;
export type BankMatchQuality = (typeof BANK_MATCH_QUALITIES)[number];

export type MatchCandidate = {
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  /** EUR with 2 decimals. */
  outstandingAmount: string;
  reasons: readonly MatchReason[];
  /** Sum of the reason weights, as ranked in the single suggestions. */
  score: number;
};

export type AssessedMatch = {
  quality: BankMatchQuality;
  match: MatchCandidate | null;
};

const AMOUNT_EVIDENCE: readonly string[] = [
  BANK_MATCH_REASON.AMOUNT_EXACT,
  BANK_MATCH_REASON.PAYMENT_ALREADY_RECORDED,
];

function has(candidate: MatchCandidate, codes: readonly string[]) {
  return candidate.reasons.some(({ code }) => codes.includes(code));
}

/**
 * Unambiguous means: the reference names the invoice, the amount is exactly its open amount, and no
 * other invoice is equally good (number and amount too, or a score as high, AUT-2917).
 */
export function assessMatches(
  candidates: readonly MatchCandidate[],
): AssessedMatch {
  if (!candidates.length) return { quality: 'NONE', match: null };
  const strong = candidates.filter(
    (candidate) =>
      has(candidate, [BANK_MATCH_REASON.INVOICE_NO_IN_REFERENCE]) &&
      has(candidate, AMOUNT_EVIDENCE),
  );
  const [best] = strong;
  return strong.length === 1 &&
    has(best, [BANK_MATCH_REASON.AMOUNT_EXACT]) &&
    candidates.every((other) => other === best || other.score < best.score)
    ? { quality: 'UNAMBIGUOUS', match: best }
    : { quality: 'REVIEW', match: null };
}

/** Two payments that claim the same invoice cannot both be booked blindly: both need a look. */
export function demoteSharedInvoices<T extends AssessedMatch>(
  items: readonly T[],
): T[] {
  const claims = new Map<string, number>();
  for (const { match } of items) {
    if (match) {
      claims.set(match.invoiceId, (claims.get(match.invoiceId) ?? 0) + 1);
    }
  }
  return items.map((item) =>
    item.match && claims.get(item.match.invoiceId)! > 1
      ? { ...item, quality: 'REVIEW', match: null }
      : item,
  );
}
