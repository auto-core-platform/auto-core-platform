import { beforeAll, describe, expect, it } from 'vitest';
import {
  inspectPdf,
  installTypst,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { buildPurchaseOrderDocument } from './purchase-order-document.document.js';
import type { PurchaseOrderDocumentData } from './purchase-order-document.data.js';

const data = (
  overrides: Partial<PurchaseOrderDocumentData> = {},
): PurchaseOrderDocumentData => ({
  orderNumber: 'PO-2026-0006',
  createdAt: new Date('2026-03-02T10:00:00Z'),
  buyer: {
    name: 'Autohaus Demo GmbH',
    street: 'Straße 1',
    zipCity: '1010 Wien',
    email: 'einkauf@autohaus.example',
    phone: null,
  },
  vendor: {
    name: 'Teile AG <x>',
    email: 'sales@teile.example',
    customerNumber: 'K-77',
    street: 'Weg 2',
    zipCity: '8010 Graz',
    country: 'AT',
    vatId: 'ATU11111111',
  },
  delivery: {
    name: 'Standort Graz',
    street: 'Annenstraße 2',
    zipCity: '8020 Graz',
  },
  supplierNote: 'bitte vor 10 Uhr',
  contact: { name: 'Eva Teile', email: 'eva@autohaus.example' },
  lines: [
    {
      position: 1,
      vendorArticleNo: null,
      sku: 'S1',
      name: 'Ölfilter',
      quantity: '2',
      unit: 'Stk',
      unitCost: '€ 5,00',
      lineTotal: '€ 10,00',
    },
  ],
  total: '€ 10,00',
  deliveryDate: null,
  ...overrides,
});

describe('purchase order PDF (Typst)', () => {
  const renderer = new TypstRenderer();

  beforeAll(() => {
    installTypst();
  }, 180_000);

  const textOf = async (
    value: PurchaseOrderDocumentData,
    language: 'de' | 'en',
  ) => {
    const { pages } = await inspectPdf(
      await renderer.render({
        tenantId: 'tenant-a',
        ...buildPurchaseOrderDocument('tenant-a', value, language),
      }),
    );
    return { pages, text: pages.map((page) => page.text).join(' ') };
  };

  it.each([
    [
      'de',
      [
        'Bestellung PO-2026-0006',
        'Unsere Kundennummer: K-77',
        'UID: ATU11111111',
        'Gesamtsumme netto',
        'Liefertermin: nach Vereinbarung',
        'Rechnung an',
        'Lieferung an',
        'Standort Graz',
        'Annenstraße 2',
        '8020 Graz',
        'Bemerkung: bitte vor 10 Uhr',
        'Ansprechpartner: Eva Teile, eva@autohaus.example',
      ],
    ],
    [
      'en',
      [
        'Purchase order PO-2026-0006',
        'Our customer no.: K-77',
        'VAT ID: ATU11111111',
        'Total net',
        'Delivery date: as agreed',
        'Invoice to',
        'Deliver to',
        'Standort Graz',
        'Remark: bitte vor 10 Uhr',
        'Contact: Eva Teile, eva@autohaus.example',
      ],
    ],
  ] as const)(
    'prints parties, lines and total in %s',
    async (language, expected) => {
      const { pages, text } = await textOf(data(), language);

      expect(pages).toHaveLength(1);
      for (const value of [
        ...expected,
        'Teile AG <x>',
        'Ölfilter',
        '€ 10,00',
      ]) {
        expect(text).toContain(value);
      }
    },
  );

  it('prints the agreed delivery date and pages long orders with a repeated header', async () => {
    const lines = Array.from({ length: 90 }, (_, index) => ({
      ...data().lines[0],
      position: index + 1,
      name: `Artikel ${index + 1} mit sehr langer Bezeichnung für den Umbruch`,
    }));
    const { pages, text } = await textOf(
      data({ lines, deliveryDate: new Date('2027-01-15T00:00:00Z') }),
      'de',
    );

    expect(pages.length).toBeGreaterThan(1);
    expect(pages[1]?.text).toContain('Bezeichnung');
    expect(text).toContain('Artikel 90');
    expect(text).toContain('Liefertermin: 15.1.2027');
  });
});
