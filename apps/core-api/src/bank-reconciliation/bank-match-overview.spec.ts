import { describe, expect, it } from 'vitest';
import { assessMatches, type MatchCandidate } from './bank-match-overview.js';
import { BANK_MATCH_REASON, BANK_MATCH_WEIGHTS } from './bank-match-score.js';
import type { ReasonCode } from './bank-match-score.js';

function candidate(invoiceId: string, codes: ReasonCode[]): MatchCandidate {
  return {
    invoiceId,
    invoiceNumber: invoiceId,
    customerName: 'Muster AG',
    outstandingAmount: '120.00',
    reasons: codes.map((code) => ({ code, value: '' })),
    score: codes.reduce((sum, code) => sum + BANK_MATCH_WEIGHTS[code], 0),
  };
}

const {
  AMOUNT_EXACT,
  INVOICE_NO_IN_REFERENCE,
  IBAN_SEEN_BEFORE,
  NAME_SIMILAR,
} = BANK_MATCH_REASON;

describe('assessMatches (AUT-2924)', () => {
  const sure = candidate('a', [AMOUNT_EXACT, INVOICE_NO_IN_REFERENCE]);

  it('is unambiguous when every other suggestion scores lower', () => {
    const weaker = candidate('b', [INVOICE_NO_IN_REFERENCE]);

    expect(assessMatches([weaker, sure])).toEqual({
      quality: 'UNAMBIGUOUS',
      match: sure,
    });
  });

  it('asks for a review when another suggestion scores as high', () => {
    // Number, known IBAN and name weigh as much as number and amount.
    const tied = candidate('b', [
      INVOICE_NO_IN_REFERENCE,
      IBAN_SEEN_BEFORE,
      NAME_SIMILAR,
    ]);

    expect(assessMatches([sure, tied])).toEqual({
      quality: 'REVIEW',
      match: null,
    });
  });
});
