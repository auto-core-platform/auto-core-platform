import { describe, expect, it } from 'vitest';
import { DiscountType, InvoiceTaxMode, Prisma } from '@prisma/client';
import { draftGlobalDiscount } from './invoice-draft-global-discount.helpers.js';
import type { FormattedInvoiceItem } from './invoice-line-items.helpers.js';

const draft = {
  tax_mode: InvoiceTaxMode.STANDARD,
  global_discount_type: DiscountType.PERCENTAGE,
  global_discount_value: new Prisma.Decimal(5),
};

const lines = [
  {
    quantity: new Prisma.Decimal(2),
    unit_price: new Prisma.Decimal(50),
    line_discount_type: DiscountType.PERCENTAGE,
    line_discount_value: new Prisma.Decimal(10),
  },
] as unknown as FormattedInvoiceItem[];

const columns = (
  sent: Parameters<typeof draftGlobalDiscount>[0],
  stored = draft,
) => {
  const header = draftGlobalDiscount(sent, stored).headerFor(lines) as {
    global_discount_type?: DiscountType | null;
    global_discount_value?: Prisma.Decimal | null;
  };
  return 'global_discount_type' in header
    ? [header.global_discount_type, header.global_discount_value?.toFixed(2)]
    : 'untouched';
};

describe('draftGlobalDiscount (AUT-3341)', () => {
  it('keeps the stored discount when none is sent', () => {
    const result = draftGlobalDiscount({}, draft);
    expect(result.amounts.globalDiscountValue?.toNumber()).toBe(5);
    expect(columns({})).toBe('untouched');
  });

  it('stores a set or changed discount', () => {
    expect(
      columns({ globalDiscountType: 'FLAT_AMOUNT', globalDiscountValue: 90 }),
    ).toEqual(['FLAT_AMOUNT', '90.00']);
  });

  it.each([
    { globalDiscountType: null, globalDiscountValue: null },
    { globalDiscountType: DiscountType.PERCENTAGE, globalDiscountValue: 0 },
  ])('removes the discount for %o', (sent) => {
    expect(columns(sent)).toEqual([null, undefined]);
  });

  it.each([
    { globalDiscountType: DiscountType.PERCENTAGE, globalDiscountValue: 101 },
    { globalDiscountType: DiscountType.FLAT_AMOUNT, globalDiscountValue: 90.01 },
    { globalDiscountType: DiscountType.FLAT_AMOUNT },
  ])('refuses %o', (sent) => {
    expect(() => columns(sent)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'INVOICE_DISCOUNT_INVALID' }),
      }),
    );
  });

  it('refuses a discount on a margin-scheme draft', () => {
    expect(() =>
      columns(
        { globalDiscountType: 'PERCENTAGE', globalDiscountValue: 5 },
        { ...draft, tax_mode: InvoiceTaxMode.MARGIN_SCHEME as 'STANDARD' },
      ),
    ).toThrow();
  });
});
