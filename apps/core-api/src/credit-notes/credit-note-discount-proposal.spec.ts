import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import { halfUpTax } from '../invoices/invoice-snapshot-v2.js';
import { extractOriginalLineSnapshots } from './credit-note-snapshot.js';
import { proposeCreditDiscount } from './credit-note-discount-proposal.js';
import { splitProportionally } from './credit-note-distribution.js';

const d = (value: string | number) => new Prisma.Decimal(value);

/** Issued invoice snapshot with one line per [net, rate]; VAT is calculated per rate like on issue. */
function snapshot(lines: Array<[string, string]>): InvoiceSnapshotV2 {
  const rates = [...new Set(lines.map(([, rate]) => rate))];
  const buckets = rates.map((rate) => {
    const net = lines
      .filter(([, r]) => r === rate)
      .reduce((sum, [n]) => sum.add(n), d(0));
    const tax = halfUpTax(net, d(rate));
    return {
      rate,
      net: net.toFixed(2),
      tax: tax.toFixed(2),
      gross: net.add(tax).toFixed(2),
    };
  });
  const total = (key: 'net' | 'gross') =>
    buckets.reduce((sum, b) => sum.add(b[key]), d(0)).toFixed(2);
  return {
    vat_calculation: 'PER_RATE',
    tax_breakdown: buckets,
    total_net: total('net'),
    total_gross: total('gross'),
    items: lines.map(([net, rate], index) => {
      const tax = halfUpTax(d(net), d(rate));
      return {
        id: `line-${index + 1}`,
        quantity: '1.000',
        net,
        tax: tax.toFixed(2),
        gross: d(net).add(tax).toFixed(2),
        tax_rate: rate,
      };
    }),
  } as unknown as InvoiceSnapshotV2;
}

const MIXED: Array<[string, string]> = [
  ['600.00', '20'],
  ['400.00', '13'],
  ['123.45', '10'],
];

function propose(
  unit: 'GROSS' | 'NET' | 'PERCENT',
  value: string,
  lines: Array<[string, string]> = MIXED,
  quantityLines: string[] = [],
) {
  const original = snapshot(lines);
  return proposeCreditDiscount({
    unit,
    value: d(value),
    originalSnapshot: original,
    originalLines: extractOriginalLineSnapshots(original),
    priorCredits: [],
    quantityLines: quantityLines.map((originalItemId) => ({
      originalItemId,
      quantity: d(1),
    })),
    priorCreditTaxBuckets: [],
  });
}

describe('credit discount distribution (AUT-2950)', () => {
  it('WHEN 100.00 gross is spread over 20/13/10 % THEN the credit is exactly 100.00', () => {
    const result = propose('GROSS', '100.00');
    expect(result.totalGross).toBe('100.00');
    expect(result.discountGross).toBe('100.00');
    expect(result.lines).toHaveLength(3);
  });

  it('WHEN any cent amount from 1.00 to 3.00 is spread over mixed rates THEN it is hit exactly', () => {
    for (let cents = 100; cents <= 300; cents += 1) {
      const value = (cents / 100).toFixed(2);
      expect(propose('GROSS', value).totalGross).toBe(value);
    }
  });

  it('WHEN one rate cannot produce the cent value THEN the next lower one is returned', () => {
    // 13 %: 88.49 net -> 99.99, 88.50 net -> 100.01.
    expect(propose('GROSS', '100.00', [['500.00', '13']]).totalGross).toBe(
      '99.99',
    );
  });

  it('WHEN 10 percent is entered THEN every line gets 10 percent of its remaining net', () => {
    expect(propose('PERCENT', '10').lines.map((l) => l.netAmount)).toEqual([
      '60.00',
      '40.00',
      '12.35',
    ]);
  });

  it('WHEN a net total is entered THEN the shares add up to it and follow the remaining net', () => {
    const result = propose('NET', '112.35');
    expect(result.discountNet).toBe('112.35');
    expect(result.lines.map((l) => l.netAmount)).toEqual([
      '60.00',
      '40.00',
      '12.35',
    ]);
  });

  it('WHEN the whole remaining gross is entered THEN no line exceeds what is left', () => {
    const all = snapshot(MIXED).total_gross;
    const result = propose('GROSS', String(all));
    expect(result.lines.map((l) => l.netAmount)).toEqual(
      MIXED.map(([net]) => net),
    );
    expect(result.totalGross).toBe(d(all).toFixed(2));
  });

  it('WHEN the split has a rest cent THEN it never lifts a line above its cap', () => {
    const shares = splitProportionally(4, [
      { id: 'a', cents: 1 },
      { id: 'b', cents: 2 },
      { id: 'c', cents: 2 },
    ]);
    expect([...shares.values()].reduce((s, v) => s + v, 0)).toBe(4);
    expect(shares.get('a')).toBeLessThanOrEqual(1);
  });

  it('WHEN a line is returned by quantity THEN the discount skips it and adds exactly 20.00 gross', () => {
    const result = propose('GROSS', '20.00', MIXED, ['line-1']);
    expect(result.lines.map((l) => l.originalItemId)).toEqual([
      'line-2',
      'line-3',
    ]);
    expect(result.discountGross).toBe('20.00');
    expect(result.totalGross).toBe('740.00');
  });

  it.each([
    ['GROSS', '5000.00'],
    ['NET', '1123.46'],
  ] as const)(
    'WHEN %s %s exceeds the remaining THEN it is refused',
    (unit, v) => {
      expect(() => propose(unit, v)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ code: 'CREDIT_LIMIT_EXCEEDED' }),
        }),
      );
    },
  );

  it('WHEN a percentage rounds to zero on every line THEN the amount is refused', () => {
    expect(() => propose('PERCENT', '0.01', [['0.10', '20']])).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'CREDIT_AMOUNT_INVALID' }),
      }),
    );
  });

  it('WHEN more than 100 percent is entered THEN it is refused', () => {
    expect(() => propose('PERCENT', '101')).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'CREDIT_AMOUNT_INVALID' }),
      }),
    );
  });
});
