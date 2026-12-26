import { Prisma } from '@prisma/client';
import {
  computeStandardInvoiceBilledLineAmounts,
  computeStandardInvoiceTotals,
} from './invoice-snapshot-v2.js';
import { MONEY_CONTRACT_FIXTURES } from './invoice-money-contract.fixtures.js';

describe('invoice money contract (server side of AUT-2632)', () => {
  it.each(MONEY_CONTRACT_FIXTURES)('$name', (fixture) => {
    const lines = fixture.lines.map((line) => ({
      id: line.id,
      quantity: new Prisma.Decimal(line.q),
      unitPrice: new Prisma.Decimal(line.p),
      grossUnitPrice: line.g ? new Prisma.Decimal(line.g) : null,
      taxRate: new Prisma.Decimal(line.rate),
      lineDiscountType: line.d?.[0] ?? null,
      lineDiscountValue: line.d ? new Prisma.Decimal(line.d[1]) : null,
    }));
    const globalType = fixture.global?.[0] ?? null;
    const globalValue = fixture.global
      ? new Prisma.Decimal(fixture.global[1])
      : null;

    const amounts = computeStandardInvoiceBilledLineAmounts(
      lines,
      globalType,
      globalValue,
    );
    const totals = computeStandardInvoiceTotals(lines, globalType, globalValue);

    expect(
      lines.map((line) =>
        amounts.get(line.id)!.net.toDecimalPlaces(2).toFixed(2),
      ),
    ).toEqual(fixture.lineNets);
    expect(totals.totalNet.toFixed(2)).toBe(fixture.net);
    expect(totals.totalTax.toFixed(2)).toBe(fixture.tax);
    expect(totals.totalGross.toFixed(2)).toBe(fixture.gross);
  });
});
