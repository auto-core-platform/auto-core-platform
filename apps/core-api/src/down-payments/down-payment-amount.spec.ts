import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  computeStandardInvoiceTotals,
  type InvoiceBilledLineInput,
} from '../invoices/invoice-snapshot-v2.js';
import {
  splitByRate,
  splitRest,
  totalsByRate,
  type DownPaymentPart,
} from './down-payment-amount.js';

const d = (value: string | number) => new Prisma.Decimal(value);

function lines(
  entries: [net: string, rate: number, discountPercent?: number][],
): InvoiceBilledLineInput[] {
  return entries.map(([net, rate, discount], index) => ({
    id: `line-${index}`,
    quantity: d(1),
    unitPrice: d(net),
    taxRate: d(rate),
    lineDiscountType: discount === undefined ? null : 'PERCENTAGE',
    lineDiscountValue: discount === undefined ? null : d(discount),
  }));
}

/** The lines of AUT-4724: rounded line by line they make 2,669.96. */
const reported = lines(
  ['135.88', '200.11', '1676.40', '151.26', '73.50', '6.50'].map((net) => [
    net,
    19,
  ]),
);

const sumOf = (parts: { gross: Prisma.Decimal }[]) =>
  parts.reduce((total, part) => total.add(part.gross), d(0)).toFixed(2);

const amounts = (parts: DownPaymentPart[]) =>
  parts.map((part) => [
    part.rate.toFixed(0),
    part.net.toFixed(2),
    part.gross.toFixed(2),
  ]);

describe('down payment amounts (AUT-4724)', () => {
  it('takes the base of the reported order from the invoice: 2,669.94', () => {
    const rates = totalsByRate(reported);

    expect(sumOf(rates)).toBe('2669.94');
    expect(amounts(splitByRate(d('2669.94'), rates))).toEqual([
      ['19', '2243.65', '2669.94'],
    ]);
  });

  it.each([
    [19, 7],
    [20, 10],
  ])(
    'adds up to the invoice for many small and discounted lines at %i %% and %i %%',
    (high, low) => {
      const mixed = lines([
        ...Array.from({ length: 25 }, (): [string, number] => ['0.03', high]),
        ...Array.from({ length: 25 }, (): [string, number] => ['0.07', low]),
        ['33.33', high, 7.5],
        ['19.99', low, 3],
      ]);
      const total = computeStandardInvoiceTotals(mixed).totalGross;
      const rates = totalsByRate(mixed);

      expect(sumOf(rates)).toBe(total.toFixed(2));
      expect(sumOf(splitByRate(total, rates))).toBe(total.toFixed(2));
    },
  );

  it('leaves the last down payment exactly what the invoice has left per rate', () => {
    const rates = totalsByRate(
      lines([
        ['10.03', 20],
        ['10.05', 10],
      ]),
    );
    const total = d(sumOf(rates));
    const first = splitByRate(total.mul('0.3').toDecimalPlaces(2), rates);
    const rest = splitRest(rates, first)!;

    for (const rate of rates) {
      const both = [...first, ...rest].filter((part) =>
        part.rate.eq(rate.rate),
      );
      expect(sumOf(both)).toBe(rate.gross.toFixed(2));
      expect(
        both.reduce((sum, part) => sum.add(part.net), d(0)).toFixed(2),
      ).toBe(rate.net!.toFixed(2));
    }
  });

  it('names no rest when the order shrank below what was asked, or lost a rate', () => {
    const rates = totalsByRate(lines([['100.00', 20]]));
    const asked = (rate: number, gross: string): DownPaymentPart[] => [
      { rate: d(rate), gross: d(gross), net: d(gross).div(2) },
    ];

    expect(splitRest(rates, asked(20, '300.00'))).toBeNull();
    expect(splitRest(rates, asked(10, '11.00'))).toBeNull();
  });

  it('is empty for an order without lines', () => {
    expect(totalsByRate([])).toEqual([]);
  });

  it('prints a total of 0.00 when a deduction meets net and gross priced lines', () => {
    const billed: InvoiceBilledLineInput[] = [
      ...lines([
        ['0.03', 20],
        ['0.03', 20],
        ['0.03', 20],
      ]),
      { ...lines([['8.33', 20]])[0], id: 'gross', grossUnitPrice: d(10) },
    ];
    const [rate] = totalsByRate(billed);
    const deduction: InvoiceBilledLineInput = {
      ...lines([['0', 20]])[0],
      id: 'deduction',
      unitPrice: rate.net!.negated(),
      grossUnitPrice: rate.gross.negated(),
      discountExempt: true,
    };

    const totals = computeStandardInvoiceTotals([...billed, deduction]);

    expect(
      [
        totals.totalNet,
        totals.totalTax,
        totals.roundingAmount,
        totals.totalGross,
      ].map((value) => value.toFixed(2)),
    ).toEqual(['0.00', '0.00', '0.00', '0.00']);
  });
});
