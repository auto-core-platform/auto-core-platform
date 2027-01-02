import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma, type PurchaseTaxCode } from '@prisma/client';

import {
  calculateLineAmounts,
  purchaseTaxPolicyForCountry,
} from './purchase-invoice.helpers.js';

/**
 * AUT-3273 contract: the web app computes these totals before a bill is saved
 * (`bill-utils.test.ts` reads the same file).
 */
type Fixture = {
  name: string;
  lines: Array<{
    quantity: number;
    unitPrice: number;
    taxRate: number;
    taxCode: PurchaseTaxCode;
  }>;
  subtotal: number;
  taxTotal: number;
  grandTotal: number;
};

const FIXTURES = JSON.parse(
  readFileSync(
    join(import.meta.dirname, 'purchase-bill-totals.contract.json'),
    'utf8',
  ),
) as Fixture[];

describe('purchase bill totals contract (server side)', () => {
  it.each(FIXTURES)('$name', (fixture) => {
    const { totalAmount } = calculateLineAmounts(
      fixture.lines.map((line) => ({ ...line, description: 'Position' })),
      'tenant-1',
      purchaseTaxPolicyForCountry('AT'),
    );
    expect(totalAmount.toNumber()).toBe(fixture.grandTotal);
    expect(
      new Prisma.Decimal(fixture.subtotal).plus(fixture.taxTotal).toNumber(),
    ).toBe(fixture.grandTotal);
  });
});
