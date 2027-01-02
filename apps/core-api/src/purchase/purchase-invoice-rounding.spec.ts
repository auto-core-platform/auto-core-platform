import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  eInvoiceTotalDifference,
  roundingDifference,
} from './purchase-invoice-rounding.js';

const invoice = (total: string, documentTotal: string | null) => ({
  total_amount: new Prisma.Decimal(total),
  document_total:
    documentTotal === null ? null : new Prisma.Decimal(documentTotal),
});

describe('roundingDifference (AUT-3265)', () => {
  it.each([
    ['120.00', '119.99', '-0.01'],
    ['119.99', '120.00', '0.01'],
    ['120.00', '119.95', '-0.05'],
  ])('rounds %s to the document total %s', (total, documentTotal, expected) => {
    expect(roundingDifference(invoice(total, documentTotal))?.toFixed(2)).toBe(
      expected,
    );
  });

  it.each([
    ['120.00', '119.94'],
    ['120.00', '120.06'],
    ['120.00', '120.00'],
    ['120.00', null],
  ])('does not round %s against %s', (total, documentTotal) => {
    expect(roundingDifference(invoice(total, documentTotal))).toBeNull();
  });
});

describe('eInvoiceTotalDifference (AUT-4302)', () => {
  const D = Prisma.Decimal;
  /** 200 lines of 0.12 net: VAT 0.02 per line, but 4.80 on the net sum of 24.00. */
  const lines = Array.from({ length: 200 }, () => ({
    quantity: new D(1),
    unit_price: new D('0.12'),
    tax_code: 'DOMESTIC' as const,
    tax_rate: new D('20.00'),
    is_rounding: false,
  }));
  const receipt = (total: string | null, net: string) => ({
    grand_total: total === null ? null : new D(total),
    content: {
      taxGroups: [{ taxCode: 'DOMESTIC', taxRate: '20', net, tax: '4.80' }],
    },
  });

  it.each([
    ['equal totals', '28.00', '24.00', 'NONE', '0.00'],
    ['a file without a total', null, '24.00', 'NONE', undefined],
    ['up to 0.05', '28.05', '99.00', 'ROUNDING', '0.05'],
    ['VAT rounding of many lines', '28.80', '24.00', 'ROUNDING', '0.80'],
    ['a different net amount', '28.80', '24.67', 'REASON_REQUIRED', '0.80'],
    [
      'more than rounding explains',
      '30.00',
      '24.00',
      'REASON_REQUIRED',
      '2.00',
    ],
  ])('%s', (_name, total, net, kind, difference) => {
    const result = eInvoiceTotalDifference(
      { total_amount: new D('28.00') },
      lines,
      receipt(total, net),
    );
    expect(result.kind).toBe(kind);
    expect(result.difference?.toFixed(2)).toBe(difference);
  });
});
