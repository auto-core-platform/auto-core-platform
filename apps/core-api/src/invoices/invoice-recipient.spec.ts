import { describe, expect, it } from '@jest/globals';
import { InvoiceTaxCase, Prisma, type Customer } from '@prisma/client';
import { assertInvoiceRecipient } from './invoice-recipient.js';
import { smallAmountLimit } from './small-amount-invoice.js';

const seller = (country_iso: 'AT' | 'DE', own: string | null = null) => ({
  country_iso,
  small_amount_invoice_limit: own ? new Prisma.Decimal(own) : null,
});

const walkIn = {
  is_walk_in: true,
  type: 'PRIVATE',
  first_name: '',
  last_name: 'Laufkundschaft',
} as Customer;

const invoice = (total: string, extra: object = {}) => ({
  sales_order_id: 'so-1',
  tax_case: InvoiceTaxCase.DOMESTIC,
  total_gross: new Prisma.Decimal(total),
  customer: walkIn,
  ...extra,
});

describe('recipient of a sale without customer data (AUT-3368)', () => {
  it.each([
    ['AT', '400.00'],
    ['DE', '250.00'],
  ] as const)('%s: passes at %s gross', (country, total) => {
    expect(() =>
      assertInvoiceRecipient(seller(country), invoice(total)),
    ).not.toThrow();
  });

  it.each([
    ['AT', '400.01'],
    ['DE', '250.01'],
  ] as const)('%s: %s gross needs name and address', (country, total) => {
    expect(() =>
      assertInvoiceRecipient(seller(country), invoice(total)),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'WALK_IN_LIMIT_EXCEEDED' }),
      }),
    );
  });

  it.each([
    ['an EU supply', { tax_case: InvoiceTaxCase.IC_SUPPLY }],
    ['reverse charge', { tax_case: InvoiceTaxCase.REVERSE_CHARGE }],
    ['a document without a sales order', { sales_order_id: null }],
    ['another customer', { customer: { ...walkIn, is_walk_in: false } }],
  ])('still wants a complete customer for %s', (_name, extra) => {
    expect(() =>
      assertInvoiceRecipient(seller('AT'), invoice('10.00', extra)),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'CUSTOMER_IDENTITY_INCOMPLETE',
        }),
      }),
    );
  });

  it('takes a lower own limit and never a higher one', () => {
    expect(smallAmountLimit(seller('AT', '150.00')).toFixed(2)).toBe('150.00');
    expect(smallAmountLimit(seller('DE', '400.00')).toFixed(2)).toBe('250.00');
  });
});
