import { describe, expect, it } from 'vitest';
import { DiscountType, Prisma } from '@prisma/client';
import {
  buildSalesQuoteDocument,
  buildSalesQuoteEmail,
  type SalesQuoteDocumentData,
} from './sales-quote.document.js';

const decimal = (value: number) => new Prisma.Decimal(value);

function quote(
  overrides: Partial<SalesQuoteDocumentData> = {},
): SalesQuoteDocumentData {
  return {
    order_number: 'SO-1',
    createdAt: new Date('2026-03-01T10:00:00Z'),
    quote_valid_until: new Date('2026-03-15'),
    show_parts_discount: null,
    site: { name: 'Werkstatt', legal_entity: null },
    customer: {
      company_name: null,
      first_name: 'Erika',
      last_name: 'Muster',
      address_street: null,
      address_zip: null,
      address_city: null,
    },
    items: [
      {
        id: 'item-1',
        description: 'Bremsscheibe',
        quantity: decimal(4),
        unit_price: decimal(50),
        total: decimal(180),
        tax_rate: decimal(20),
        line_discount_type: DiscountType.PERCENTAGE,
        line_discount_value: decimal(10),
      },
    ],
    ...overrides,
  };
}

const text = (data: SalesQuoteDocumentData) =>
  JSON.stringify(
    buildSalesQuoteDocument('tenant-1', data, 'de').snapshot.blocks,
  ).replace(/\u00a0/g, ' ');

describe('sales quote document (AUT-3370)', () => {
  it('WHEN a quote is printed THEN validity, discount and gross total are on it', () => {
    const printed = text(quote());
    expect(printed).toContain('Angebot SO-1');
    expect(printed).toContain('15.03.2026');
    expect(printed).toContain('10 %');
    expect(printed).toContain('€ 216,00');
  });

  it.each([
    ['de', 'Ihre Bestellnummer'],
    ['en', 'Your order number'],
  ] as const)(
    "WHEN the quote has the customer's order number THEN it is on it in %s (AUT-4910)",
    (language, label) => {
      const printed = (data: SalesQuoteDocumentData) =>
        JSON.stringify(
          buildSalesQuoteDocument('tenant-1', data, language).snapshot.blocks,
        );

      const withNumber = printed(quote({ payer_order_number: 'PO-4910' }));

      expect(withNumber).toContain(label);
      expect(withNumber).toContain('PO-4910');
      expect(printed(quote())).not.toContain(label);
    },
  );

  it('WHEN the customer sees no discount THEN the net unit price is printed', () => {
    const printed = text(quote({ show_parts_discount: false }));
    expect(printed).not.toContain('Rabatt');
    expect(printed).toContain('€ 45,00');
  });

  it.each([
    ['de', 'Angebot SO-1 von Werkstatt', 'gültig bis 15.03.2026'],
    ['en', 'Quote SO-1 from Werkstatt', 'valid until 15/03/2026'],
  ] as const)(
    'WHEN mailed in %s THEN the validity is named',
    (language, subject, body) => {
      const email = buildSalesQuoteEmail(quote(), language);
      expect(email.subject).toBe(subject);
      expect(email.text).toContain(body);
    },
  );
});
