import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { invoiceCredit } from './vehicle-loan.split.js';

const money = (value: number) => new Prisma.Decimal(value);

describe('invoiceCredit (AUT-4601, AUT-4602)', () => {
  it.each<[string, { amount: Prisma.Decimal | null } | null, string]>([
    ['the whole value without a loan', null, '6800.00'],
    [
      'the whole value while the amount is unknown',
      { amount: null },
      '6800.00',
    ],
    ['the part above the loan', { amount: money(5000) }, '1800.00'],
    ['nothing when the loan is higher', { amount: money(7000) }, '0.00'],
  ])('credits %s', (_what, loan, expected) => {
    expect(invoiceCredit(money(6800), loan).toFixed(2)).toBe(expected);
  });
});
