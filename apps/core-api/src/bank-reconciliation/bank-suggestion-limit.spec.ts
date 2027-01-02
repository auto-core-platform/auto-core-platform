import { describe, expect, it } from 'vitest';
import { BANK_MATCH_REASON } from './bank-match-score.js';
import { limitSuggestions } from './bank-suggestion-limit.js';

const suggestion = (invoiceId: string, score: number, named = false) => ({
  dueDate: new Date(Date.UTC(2020, 0, 1)),
  suggestion: {
    invoiceId,
    invoiceNumber: invoiceId,
    score,
    reasons: named
      ? [{ code: BANK_MATCH_REASON.INVOICE_NO_IN_REFERENCE, value: invoiceId }]
      : [],
  },
});

const ids = (list: ReturnType<typeof suggestion>[]) =>
  list.map(({ suggestion }) => suggestion.invoiceId);

describe('limitSuggestions', () => {
  it('keeps every named invoice on top of three others, best first', () => {
    const ranked = [
      suggestion('o1', 20),
      suggestion('n2', 60, true),
      suggestion('o2', 15),
      suggestion('n1', 60, true),
      suggestion('o3', 10),
      suggestion('o4', 5),
      suggestion('n3', 60, true),
      suggestion('n4', 60, true),
    ];
    expect(ids(limitSuggestions(ranked))).toEqual([
      'n1',
      'n2',
      'n3',
      'n4',
      'o1',
      'o2',
      'o3',
    ]);
  });

  it('caps named invoices at the confirmation limit of 50', () => {
    const ranked = Array.from({ length: 51 }, (_, index) =>
      suggestion(`n${index}`, 60, true),
    );
    expect(limitSuggestions(ranked)).toHaveLength(50);
  });

  it('returns nothing for no candidates', () => {
    expect(limitSuggestions([])).toEqual([]);
  });
});
