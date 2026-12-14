import { describe, expect, it } from '@jest/globals';
import {
  buildPurchaseOrderDocumentData,
  buildPurchaseOrderEmail,
  firstVendorArticleNumbers,
  buildPurchaseOrderHtml,
  type PurchaseOrderDocumentData,
} from './purchase-order-document.layout.js';

const data: PurchaseOrderDocumentData = {
  orderNumber: 'PO-2026-0006',
  createdAt: new Date('2026-03-02T10:00:00Z'),
  buyer: {
    name: 'Autohaus <Muster>',
    street: 'Hauptstraße 1',
    zipCity: '1010 Wien',
    email: 'einkauf@example.test',
    phone: null,
  },
  vendor: {
    name: 'Mahle Parts',
    email: 'sales@mahle-parts.example',
    customerNumber: 'K-4711',
  },
  lines: [
    {
      position: 1,
      vendorArticleNo: 'OX-123',
      sku: 'SKU-1',
      name: 'Ölfilter',
      quantity: '2',
      unit: 'pcs',
      unitCost: '€ 5,00',
      lineTotal: '€ 10,00',
    },
    {
      position: 2,
      vendorArticleNo: null,
      sku: 'SKU-2',
      name: 'Luftfilter',
      quantity: '1',
      unit: 'pcs',
      unitCost: '€ 8,00',
      lineTotal: '€ 8,00',
    },
  ],
  total: '€ 18,00',
  deliveryDate: null,
};

describe('purchase order document layout (AUT-1568)', () => {
  it('renders header, vendor, lines with vendor article numbers, total and delivery', () => {
    const html = buildPurchaseOrderHtml(data, 'de');
    expect(html).toContain('Bestellung PO-2026-0006');
    expect(html).toContain('Mahle Parts');
    expect(html).toContain('OX-123');
    expect(html).toContain('Gesamtsumme netto: € 18,00');
    expect(html).toContain('Liefertermin: nach Vereinbarung');
  });

  it('prints a dash for a line without purchase price and leaves it out of the total (AUT-2327)', () => {
    const doc = buildPurchaseOrderDocumentData(
      {
        order_number: 'PO-1',
        createdAt: new Date('2026-03-02T10:00:00Z'),
        site: null,
        vendor: { name: 'Mahle', email: null, customer_number: null },
        delivery_date: null,
        items: [
          {
            catalog_item_id: 'c1',
            quantity: 2,
            unit_cost: 5,
            catalog_item: { sku: 'A', name: 'A', unit: 'pcs' },
          },
          {
            catalog_item_id: 'c2',
            quantity: 1,
            unit_cost: null,
            catalog_item: { sku: 'B', name: 'B', unit: 'pcs' },
          },
        ],
      } as unknown as Parameters<typeof buildPurchaseOrderDocumentData>[0],
      new Map(),
    );
    expect(doc.lines[1]).toMatchObject({ unitCost: '–', lineTotal: '–' });
    expect(doc.total).toBe(doc.lines[0].lineTotal);
  });

  it.each([
    ['de', new Date('2027-01-15T00:00:00Z'), 'Liefertermin: 15.1.2027'],
    ['en', new Date('2027-01-15T00:00:00Z'), 'Delivery date: 15/01/2027'],
    ['de', null, 'Liefertermin: nach Vereinbarung'],
    ['en', null, 'Delivery date: as agreed'],
  ] as const)(
    'prints the delivery date (%s, %s)',
    (language, deliveryDate, expected) => {
      const html = buildPurchaseOrderHtml({ ...data, deliveryDate }, language);
      expect(html).toContain(expected);
    },
  );

  it.each([
    ['de', 'Unsere Kundennummer: K-4711'],
    ['en', 'Our customer no.: K-4711'],
  ] as const)(
    'prints our customer number at the vendor (%s, AUT-1831)',
    (language, expected) => {
      expect(buildPurchaseOrderHtml(data, language)).toContain(expected);
    },
  );

  it('maps the vendor own_customer_number, not the creditor account number (AUT-1831)', () => {
    const built = buildPurchaseOrderDocumentData(
      {
        order_number: 'PO-1',
        createdAt: new Date('2026-03-02T10:00:00Z'),
        expected_delivery_date: null,
        vendor: { name: 'V', email: null, own_customer_number: 'KD-9' },
        site: null,
        items: [],
      },
      new Map(),
    );
    expect(built.vendor.customerNumber).toBe('KD-9');
  });

  it('leaves out the vendor email and customer number lines when the vendor has none (AUT-1832)', () => {
    const html = buildPurchaseOrderHtml(
      {
        ...data,
        vendor: { name: 'Händler ums Eck', email: null, customerNumber: null },
      },
      'de',
    );
    expect(html).toContain('Händler ums Eck');
    expect(html).not.toContain('null');
    expect(html).not.toContain('Kundennummer:');
  });

  it('escapes HTML in tenant-controlled text', () => {
    const html = buildPurchaseOrderHtml(data, 'en');
    expect(html).toContain('Autohaus &lt;Muster&gt;');
    expect(html).not.toContain('<Muster>');
    expect(html).toContain('Purchase order PO-2026-0006');
  });

  it('builds a localized e-mail', () => {
    expect(buildPurchaseOrderEmail(data, 'de').subject).toBe(
      'Bestellung PO-2026-0006 von Autohaus <Muster>',
    );
    expect(buildPurchaseOrderEmail(data, 'en').text).toContain('attached');
  });
});

describe('purchase order document data (AUT-1568)', () => {
  const base = {
    order_number: 'PO-1',
    createdAt: new Date('2026-03-02T10:00:00Z'),
    expected_delivery_date: null,
    vendor: { name: 'V', email: 'v@example.test', own_customer_number: 'A' },
    items: [
      {
        catalog_item_id: 'c1',
        quantity: 3,
        unit_cost: 2.5,
        catalog_item: { sku: 'S', name: 'N', unit: 'pcs' },
      },
    ],
  };

  it('keeps the first vendor article number per item', () => {
    const map = firstVendorArticleNumbers([
      { catalog_item_id: 'c1', vendor_article_no: 'A1' },
      { catalog_item_id: 'c1', vendor_article_no: 'A2' },
    ]);
    expect(map.get('c1')).toBe('A1');
  });

  it('computes line and order totals and uses the legal entity as buyer', () => {
    const doc = buildPurchaseOrderDocumentData(
      {
        ...base,
        site: {
          name: 'Site',
          legal_entity: {
            name: 'Entity',
            address_street: 'Str 1',
            address_zip: '1010',
            address_city: 'Wien',
            email: null,
            phone: null,
          },
        },
      },
      new Map([['c1', 'OX']]),
    );
    expect(doc.buyer).toMatchObject({ name: 'Entity', zipCity: '1010 Wien' });
    expect(doc.lines[0].vendorArticleNo).toBe('OX');
    expect(doc.lines[0].lineTotal).toContain('7,50');
    expect(doc.total).toContain('7,50');
  });

  it('falls back to the site name without a legal entity or address', () => {
    const doc = buildPurchaseOrderDocumentData(
      { ...base, site: { name: 'Site', legal_entity: null } },
      new Map(),
    );
    expect(doc.buyer).toMatchObject({
      name: 'Site',
      street: null,
      zipCity: null,
    });
    expect(doc.lines[0].vendorArticleNo).toBeNull();
    const none = buildPurchaseOrderDocumentData(
      { ...base, site: null },
      new Map(),
    );
    expect(none.buyer.name).toBe('');
  });
});
