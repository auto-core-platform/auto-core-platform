import { describe, expect, it } from 'vitest';
import { compareRankedSuggestions } from './bank-suggestion-order.js';

function ranked(
  invoiceNumber: string,
  dueDay: number,
  score = 25,
  invoiceId = invoiceNumber,
) {
  return {
    dueDate: new Date(Date.UTC(2020, 0, dueDay)),
    suggestion: { score, invoiceNumber, invoiceId },
  };
}

const order = (...items: ReturnType<typeof ranked>[]) =>
  items
    .sort(compareRankedSuggestions)
    .map(({ suggestion }) => suggestion.invoiceNumber);

describe('compareRankedSuggestions (AUT-2917)', () => {
  it('keeps the higher score first, whatever the due date', () => {
    expect(order(ranked('RE-1', 1, 20), ranked('RE-2', 9, 25))).toEqual([
      'RE-2',
      'RE-1',
    ]);
  });

  it('orders a tie by due date, oldest first, not by id', () => {
    expect(
      order(ranked('RE-1', 9, 25, 'a'), ranked('RE-2', 1, 25, 'b')),
    ).toEqual(['RE-2', 'RE-1']);
  });

  it('orders the same due date by invoice number, counting digits as numbers', () => {
    expect(
      order(ranked('RE-10', 1, 25, 'a'), ranked('RE-9', 1, 25, 'b')),
    ).toEqual(['RE-9', 'RE-10']);
  });
});
