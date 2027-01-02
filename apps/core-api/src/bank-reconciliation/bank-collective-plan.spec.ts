import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { planCollective } from './bank-collective-plan.js';

const d = (value: number | string) => new Prisma.Decimal(value);
const bill = (
  invoiceId: string,
  open: number,
  extra: { discount?: number; amount?: number } = {},
) => ({
  invoiceId,
  open: d(open),
  discount: d(extra.discount ?? 0),
  amount: extra.amount === undefined ? null : d(extra.amount),
});
const credit = (amount: number) => ({ creditNoteId: 'c', amount: d(amount) });

const plan = (
  debit: number,
  bills: ReturnType<typeof bill>[],
  credits: ReturnType<typeof credit>[] = [],
  restReason: string | null = null,
) => planCollective({ debit: d(debit), bills, credits, restReason });

const money = (rows: ReturnType<typeof plan>['rows']) =>
  rows
    .filter((row) => !row.creditNoteId)
    .reduce((sum, row) => sum.plus(row.amount), d(0))
    .toFixed(2);

const refusal = (code: string, extra: Record<string, string> = {}) =>
  expect.objectContaining({
    response: expect.objectContaining({ code, ...extra }),
  });

describe('planCollective (AUT-4617)', () => {
  it('settles the bills less discount and credit with exactly the debit', () => {
    const result = plan(
      270,
      [bill('a', 100, { discount: 2 }), bill('b', 200)],
      [credit(28)],
    );
    expect(money(result.rows)).toBe('270.00');
    expect(result.paidInvoiceIds).toEqual(['a', 'b']);
    expect(result.rows.filter((row) => row.creditNoteId)).toEqual([
      expect.objectContaining({ invoiceId: 'b', amount: d(28) }),
    ]);
  });

  it('refuses a sum that differs by 12.00 and names the difference', () => {
    expect(() => plan(288, [bill('a', 100), bill('b', 200)])).toThrow(
      refusal('BANK_COLLECTIVE_SUM_MISMATCH', { difference: '12.00' }),
    );
  });

  it('refuses a rest of 0.06 even with a reason', () => {
    expect(() => plan(99.94, [bill('a', 100)], [], 'Rundung')).toThrow(
      refusal('BANK_COLLECTIVE_SUM_MISMATCH'),
    );
  });

  it('needs a reason for a rest up to 0.05', () => {
    expect(() => plan(99.95, [bill('a', 100)])).toThrow(
      refusal('BANK_COLLECTIVE_REST_REASON_REQUIRED', { difference: '0.05' }),
    );
  });

  it.each([
    ['short', 99.97, '99.97', '0.03'],
    ['over', 100.03, '100.03', '0.00'],
  ])('writes off a rest when the debit is %s', (_, debit, amount, discount) => {
    const [row] = plan(debit, [bill('a', 100)], [], 'Rundung').rows;
    expect(row.amount.toFixed(2)).toBe(amount);
    expect(row.discount.toFixed(2)).toBe(discount);
    expect(row.note).toBe('Rundung');
  });

  it('pays one bill in part and leaves it open', () => {
    const result = plan(140, [bill('a', 100), bill('b', 200, { amount: 40 })]);
    expect(money(result.rows)).toBe('140.00');
    expect(result.paidInvoiceIds).toEqual(['a']);
  });

  it('refuses two part payments', () => {
    expect(() =>
      plan(20, [
        bill('a', 100, { amount: 10 }),
        bill('b', 100, { amount: 10 }),
      ]),
    ).toThrow(refusal('BANK_COLLECTIVE_ONE_PARTIAL'));
  });

  it('refuses more than a bill has open', () => {
    expect(() => plan(120, [bill('a', 100, { amount: 120 })])).toThrow(
      refusal('BANK_ALLOCATION_EXCEEDS_BALANCE'),
    );
  });

  it('keeps money on a discounted bill when a credit covers most of it', () => {
    const result = plan(
      10,
      [bill('a', 100, { discount: 2 }), bill('b', 12)],
      [credit(100)],
    );
    expect(money(result.rows)).toBe('10.00');
    expect(result.rows.find((row) => row.discount.gt(0))!.amount.gt(0)).toBe(
      true,
    );
  });
});
