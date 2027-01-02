import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { computeStandardInvoiceTotals } from './invoice-snapshot-v2.js';
import { resolveTargetGrossDiscount } from './invoice-target-gross.js';

const d = (value: number | string) => new Prisma.Decimal(value);

const line = (
  id: string,
  unitPrice: string,
  taxRate = '20',
  quantity = '1',
) => ({
  id,
  quantity: d(quantity),
  unitPrice: d(unitPrice),
  taxRate: d(taxRate),
  lineDiscountType: null,
  lineDiscountValue: null,
});

/** The totals the invoice states with the resolved discount. */
function totalsFor(lines: ReturnType<typeof line>[], target: string) {
  const { type, value, agreedGross } = resolveTargetGrossDiscount(
    lines,
    target,
  );
  return computeStandardInvoiceTotals(lines, type, value, agreedGross);
}

describe('resolveTargetGrossDiscount (AUT-4064)', () => {
  const fiveTasks = ['80', '95.50', '33.33', '120', '17.17'].map(
    (price, index) => line(`l${index}`, price),
  );

  it('WHEN € 300 flat is agreed over five tasks THEN the gross is exactly 300.00 without a rounding row', () => {
    const totals = totalsFor(fiveTasks, '300.00');
    expect(totals.totalGross.toFixed(2)).toBe('300.00');
    expect(totals.roundingAmount.toFixed(2)).toBe('0.00');
  });

  it.each(['10', '13', '0'])(
    'WHEN lines have 20 % and %s % VAT THEN every whole euro is met to the cent',
    (rate) => {
      const mixed = [
        line('a', '199.99', '20', '2'),
        line('b', '45.45'),
        line('c', '12.34', rate, '3'),
      ];
      for (let target = 1; target <= 400; target += 1) {
        const totals = totalsFor(mixed, String(target));
        expect(totals.totalGross.toFixed(2)).toBe(target.toFixed(2));
        expect(
          totals.totalNet
            .add(totals.totalTax)
            .add(totals.roundingAmount)
            .toFixed(2),
        ).toBe(target.toFixed(2));
        expect(totals.roundingAmount.abs().lte('0.02')).toBe(true);
      }
    },
  );

  it('WHEN VAT rounding skips the amount THEN the rounding row carries the cent', () => {
    const totals = totalsFor([line('a', '200')], '100.05');
    expect(totals.totalGross.toFixed(2)).toBe('100.05');
    expect(totals.roundingAmount.abs().toFixed(2)).toBe('0.01');
  });

  it('WHEN no discount is as close as one cent off THEN the price is kept without a discount', () => {
    const lines = [line('a', '83.33')];
    expect(resolveTargetGrossDiscount(lines, '99.99').type).toBeNull();
    const totals = totalsFor(lines, '99.99');
    expect(totals.totalGross.toFixed(2)).toBe('99.99');
    expect(totals.roundingAmount.toFixed(2)).toBe('-0.01');
  });

  it('WHEN the lines changed since the price was agreed THEN no rounding forces the old price', () => {
    const totals = computeStandardInvoiceTotals(
      [line('a', '200')],
      null,
      null,
      d('100.05'),
    );
    expect(totals.totalGross.toFixed(2)).toBe('240.00');
    expect(totals.roundingAmount.toFixed(2)).toBe('0.00');
  });

  it('WHEN the price equals the total THEN there is no discount', () => {
    expect(resolveTargetGrossDiscount([line('a', '100')], '120')).toEqual({
      type: null,
      value: null,
      agreedGross: null,
    });
  });

  it('WHEN the price is above the total THEN it is refused with that total', () => {
    expect(() =>
      resolveTargetGrossDiscount([line('a', '100')], '120.01'),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'INVOICE_DISCOUNT_TARGET_TOO_HIGH',
          max: '120.00',
        }),
      }),
    );
  });
});
