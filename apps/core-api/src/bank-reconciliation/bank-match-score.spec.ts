import { Prisma } from '@prisma/client';
import { compareSuggestions, scoreBankMatch } from './bank-match-score.js';

const transfer = {
  availableAmount: new Prisma.Decimal(100),
  reference_text: 'Payment RE-2026-123',
  remitter_name: 'Max Muster',
  remitter_iban_last4: '0123',
};
const invoice = { outstanding: new Prisma.Decimal(100), name: 'Muster Max' };

describe('scoreBankMatch', () => {
  it('ranks name and exact amount below an explicit invoice reference', () => {
    const nameMatch = scoreBankMatch(
      transfer,
      { ...invoice, number: 'RE-2026-12' },
      false,
    );
    const referenceMatch = scoreBankMatch(
      transfer,
      { ...invoice, number: 'RE-2026-123' },
      false,
    );
    expect(nameMatch.reasons.map(({ code }) => code)).toEqual([
      'AMOUNT_EXACT',
      'NAME_SIMILAR',
    ]);
    expect(nameMatch.score).toBeLessThan(referenceMatch.score);
  });

  it('weights confirmed remitter history above amount alone', () => {
    const candidate = {
      ...invoice,
      number: 'RE-2026-12',
      name: 'Another Customer',
    };
    const amountMatch = scoreBankMatch(transfer, candidate, false);
    const ibanMatch = scoreBankMatch(transfer, candidate, true);
    expect(ibanMatch.reasons).toContainEqual({
      code: 'IBAN_SEEN_BEFORE',
      value: '0123',
    });
    expect(amountMatch.score).toBeLessThan(ibanMatch.score);
  });
});

const hasInvoiceReference = (reference: string, number: string): boolean =>
  scoreBankMatch(
    {
      ...transfer,
      reference_text: reference,
      availableAmount: new Prisma.Decimal(1),
    },
    { ...invoice, number, name: '' },
    false,
  ).reasons.some(({ code }) => code === 'INVOICE_NO_IN_REFERENCE');

describe('invoice number recognition', () => {
  const number = 'RE-2026-0006';
  it.each([
    'RE 2026 0006',
    'RE20260006',
    'Re.Nr. 2026/0006',
    're-2026-0006',
    'Re.Nr. 2026/0006 Service',
    'Rechnung 2026 0006',
    '2026-0006',
    'Rg. 2026-0006',
    'Zahlung RE2026/0006 danke',
  ])('recognizes %s', (reference) => {
    expect(hasInvoiceReference(reference, number)).toBe(true);
  });

  it.each([
    'RE-2026-00061',
    'RE-2026-0060',
    'RE-2026-006',
    'RE 12026 0006',
    'Kaufvertrag VS-2026-0006',
    'SO-2026-0006',
    'GS 2026/0006',
    'Zahlung ohne Nummer',
    '',
  ])('does not recognize %s', (reference) => {
    expect(hasInvoiceReference(reference, number)).toBe(false);
  });

  it.each([
    ['2026-0006', 'Zahlung 2026-0006'],
    ['2026-RE-0006', 'Zahlung 2026-RE-0006'],
  ])(
    'always recognizes the exact number %s in %s',
    (customNumber, reference) => {
      expect(hasInvoiceReference(reference, customNumber)).toBe(true);
    },
  );

  it('keeps exact matching for numbers with a single digit group', () => {
    expect(hasInvoiceReference('Zahlung A4711 danke', 'A4711')).toBe(true);
    expect(hasInvoiceReference('Zahlung A47112', 'A4711')).toBe(false);
  });
});

describe('compareSuggestions (AUT-2918)', () => {
  const hit = (invoiceId: string, score: number, dueDate: string) => ({
    invoiceId,
    score,
    dueDate,
  });

  it('ranks by score, then oldest due date, then id', () => {
    const ranked = [
      hit('a', 5, '2026-03-01'),
      hit('b', 5, '2026-01-01'),
      hit('c', 80, '2026-09-01'),
      hit('d', 5, '2026-01-01'),
    ].sort(compareSuggestions);
    expect(ranked.map(({ invoiceId }) => invoiceId)).toEqual([
      'c',
      'b',
      'd',
      'a',
    ]);
  });
});
