import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { receivableSearchMatcher } from './receivables-search.js';

const item = {
  invoiceNumber: 'RE-2026-0017',
  customerName: 'Muster Autohaus GmbH',
  outstanding: new Prisma.Decimal('1889.28'),
};

describe('receivableSearchMatcher (AUT-2932)', () => {
  it.each([
    're-2026-0017',
    '0017',
    'autohaus',
    'gmbh muster',
    'muster 0017',
    '1.889,28',
    '1889,28',
    '1889.28',
    '€ 1.889,28',
  ])('finds the item for %s', (search) => {
    expect(receivableSearchMatcher(search)(item)).toBe(true);
  });

  it.each(['0018', 'muster 0018', '1.889,29', '889,28'])(
    'does not find the item for %s',
    (search) => {
      expect(receivableSearchMatcher(search)(item)).toBe(false);
    },
  );

  it('matches by name when the invoice has no number', () => {
    const unnumbered = { ...item, invoiceNumber: null };
    expect(receivableSearchMatcher('muster')(unnumbered)).toBe(true);
  });
});
