import { Prisma } from '@prisma/client';
import { roundingDifference } from './purchase-invoice-rounding.js';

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
