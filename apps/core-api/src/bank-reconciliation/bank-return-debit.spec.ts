import { describe, expect, it } from 'vitest';
import { Prisma, type BankTransaction } from '@prisma/client';
import { isReturnTarget, scoreReturnCandidate } from './bank-return-debit.js';

const base = {
  tenant_id: 't1',
  legal_entity_id: 'le1',
  currency: 'EUR',
  amount: new Prisma.Decimal('2734.08'),
};
const credit = {
  ...base,
  is_credit: true,
  status: 'MATCHED',
} as Pick<
  BankTransaction,
  | 'tenant_id'
  | 'legal_entity_id'
  | 'amount'
  | 'currency'
  | 'is_credit'
  | 'status'
>;

describe('isReturnTarget', () => {
  it('accepts a matched credit of the same account and amount', () => {
    expect(isReturnTarget(base, credit)).toBe(true);
  });

  it.each([
    ['another amount', { amount: new Prisma.Decimal('1.00') }],
    ['another tenant', { tenant_id: 't2' }],
    ['another legal entity', { legal_entity_id: 'le2' }],
    ['an unmatched credit', { status: 'UNMATCHED' as const }],
    ['a debit', { is_credit: false }],
    ['another currency', { currency: 'CHF' }],
  ])('refuses %s', (_label, change) => {
    expect(isReturnTarget(base, { ...credit, ...change })).toBe(false);
  });
});

describe('scoreReturnCandidate', () => {
  const debit = {
    reference_text: 'RUECKLASTSCHRIFT RE-2026-0017 mangels Deckung',
    remitter_iban_fingerprint: 'fp',
  };

  it('ranks invoice reference and same IBAN above the amount alone', () => {
    const strong = scoreReturnCandidate(
      debit,
      { remitter_iban_fingerprint: 'fp' },
      ['RE-2026-0017'],
    );
    const weak = scoreReturnCandidate(
      debit,
      { remitter_iban_fingerprint: null },
      ['RE-2026-0099'],
    );
    expect(strong.reasons).toEqual([
      'INVOICE_REFERENCE',
      'SAME_IBAN',
      'SAME_AMOUNT',
    ]);
    expect(weak.reasons).toEqual(['SAME_AMOUNT']);
    expect(strong.score).toBeGreaterThan(weak.score);
  });
});
