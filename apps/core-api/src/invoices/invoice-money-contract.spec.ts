import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DiscountType, Prisma } from '@prisma/client';
import {
  computeStandardInvoiceBilledLineAmounts,
  computeStandardInvoiceTaxBreakdown,
  computeStandardInvoiceTotals,
  type InvoiceBilledLineInput,
} from './invoice-snapshot-v2.js';
import { roundedLineNet, sumRoundedLineNets } from './line-net.js';

/**
 * AUT-4788 contract: one file of examples for both money calculations. The web reads the same file
 * (`apps/core-web/src/lib/money.contract.test.ts`).
 */
type Fixture = {
  name: string;
  lines: Array<{
    id: string;
    quantity: number;
    unitPrice: number;
    taxRate: number;
    /** Agreed gross unit price of a gross-priced line. */
    grossUnitPrice?: number;
    discountType?: DiscountType;
    discountValue?: number;
  }>;
  documentDiscount?: { type: DiscountType; value: number };
  lineNets: number[];
  net: number;
  vat: Array<{ rate: number; net: number; tax: number }>;
  rounding: number;
  gross: number;
};

const FIXTURES = JSON.parse(
  readFileSync(join(import.meta.dirname, 'money.contract.json'), 'utf8'),
) as Fixture[];

const decimalOrNull = (value: number | undefined): Prisma.Decimal | null =>
  value === undefined ? null : new Prisma.Decimal(value);

function billedLine(line: Fixture['lines'][number]): InvoiceBilledLineInput {
  return {
    id: line.id,
    quantity: new Prisma.Decimal(line.quantity),
    unitPrice: new Prisma.Decimal(line.unitPrice),
    grossUnitPrice: decimalOrNull(line.grossUnitPrice),
    taxRate: new Prisma.Decimal(line.taxRate),
    lineDiscountType: line.discountType ?? null,
    lineDiscountValue: decimalOrNull(line.discountValue),
  };
}

const netLine = (line: Fixture['lines'][number]) => ({
  quantity: line.quantity,
  unitPrice: line.unitPrice,
  line_discount_type: line.discountType ?? null,
  line_discount_value: line.discountValue ?? null,
});

describe('money contract (server side, same file as the web)', () => {
  it.each(FIXTURES)('$name', (fixture) => {
    const lines = fixture.lines.map(billedLine);
    const type = fixture.documentDiscount?.type ?? null;
    const value = decimalOrNull(fixture.documentDiscount?.value);

    const amounts = computeStandardInvoiceBilledLineAmounts(lines, type, value);
    const totals = computeStandardInvoiceTotals(lines, type, value);
    const vat = computeStandardInvoiceTaxBreakdown(lines, type, value);

    expect(
      lines.map((line) => Number(amounts.get(line.id)!.net.toFixed(2)) + 0),
    ).toEqual(fixture.lineNets);
    expect(
      vat.map((bucket) => ({
        rate: Number(bucket.rate),
        net: Number(bucket.net) + 0,
        tax: Number(bucket.tax) + 0,
      })),
    ).toEqual(fixture.vat);
    expect(totals.totalNet.toNumber() + 0).toBe(fixture.net);
    expect(totals.roundingAmount.toNumber() + 0).toBe(fixture.rounding);
    expect(totals.totalGross.toNumber()).toBe(fixture.gross);
  });

  it.each(FIXTURES.filter((fixture) => !fixture.documentDiscount))(
    'rounded line net and their sum: $name',
    (fixture) => {
      const lines = fixture.lines.map(netLine);

      expect(lines.map((line) => roundedLineNet(line).toNumber() + 0)).toEqual(
        fixture.lineNets,
      );
      expect(sumRoundedLineNets(lines).toNumber()).toBe(fixture.net);
    },
  );
});
