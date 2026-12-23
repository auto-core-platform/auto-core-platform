import { BANK_MATCH_REASON, type MatchReason } from './bank-match-score.js';
import { MAX_ALLOCATIONS } from './bank-matching.dto.js';
import {
  compareRankedSuggestions,
  type RankedSuggestion,
} from './bank-suggestion-order.js';

const SUGGESTION_LIMIT = 3;

type Ranked = {
  invoiceId: string;
  invoiceNumber: string;
  score: number;
  reasons: MatchReason[];
};

/**
 * Best matches first. Invoices named in the reference do not count toward the limit of
 * three; they are capped like a confirmation (AUT-2916).
 */
export function limitSuggestions<T extends Ranked>(
  ranked: readonly RankedSuggestion<T>[],
): RankedSuggestion<T>[] {
  let named = 0;
  let others = 0;
  return [...ranked]
    .sort(compareRankedSuggestions)
    .filter(({ suggestion }) =>
      suggestion.reasons.some(
        ({ code }) => code === BANK_MATCH_REASON.INVOICE_NO_IN_REFERENCE,
      )
        ? ++named <= MAX_ALLOCATIONS
        : ++others <= SUGGESTION_LIMIT,
    );
}
