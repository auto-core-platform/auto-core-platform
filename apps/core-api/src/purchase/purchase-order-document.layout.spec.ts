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
    street: null,
    zipCity: null,
    country: null,
    vatId: null,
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
        vendor: {
          name: 'Händler ums Eck',
          email: null,
          customerNumber: null,
          street: null,
          zipCity: null,
          country: null,
          vatId: null,
        },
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

  describe('German units, numbers and vendor address (AUT-2580)', () => {
    const order = {
      order_number: 'PO-1',
      createdAt: new Date('2026-03-02T10:00:00Z'),
      expected_delivery_date: null,
      vendor: {
        name: 'V',
        email: null,
        own_customer_number: null,
        address_street: 'Teststraße 5',
        address_zip: '4020',
        address_city: 'Linz',
        address_country: 'AT',
        vat_id: 'ATU12345678',
      },
      site: null,
      items: [
        {
          catalog_item_id: 'c1',
          quantity: '12',
          unit_cost: '0.1',
          catalog_item: { sku: 'A', name: 'A', unit: 'pcs' },
        },
        {
          catalog_item_id: 'c2',
          quantity: '20.5',
          unit_cost: '0.2',
          catalog_item: { sku: 'B', name: 'B', unit: 'l' },
        },
      ],
    };

    it('shows 12 Stk. and 20,5 l without English unit codes', () => {
      const built = buildPurchaseOrderDocumentData(order, new Map());
      const html = buildPurchaseOrderHtml(built, 'de');
      expect(html).toContain('12 Stk.');
      expect(html).toContain('20,5 l');
      expect(html).not.toContain('pcs');
      expect(html).not.toContain('20.5');
    });

    it.each([
      ['pcs', 'Stk.'],
      ['l', 'l'],
      ['m', 'm'],
      ['kg', 'kg'],
      ['set', 'Satz'],
    ])('maps unit %s to %s', (unit, label) => {
      const built = buildPurchaseOrderDocumentData(
        {
          ...order,
          items: [
            {
              ...order.items[0],
              catalog_item: { sku: 'A', name: 'A', unit },
            },
          ],
        },
        new Map(),
      );
      expect(built.lines[0].unit).toBe(label);
    });

    it('rounds and sums in decimal, not float (3 x 1,005 becomes 3,02)', () => {
      const built = buildPurchaseOrderDocumentData(
        {
          ...order,
          items: [{ ...order.items[0], quantity: '3', unit_cost: '1.005' }],
        },
        new Map(),
      );
      expect(built.lines[0].lineTotal).toMatch(/^€\s3,02$/);
      expect(built.total).toMatch(/^€\s3,02$/);
    });

    it('prints the vendor address and VAT ID in the vendor block', () => {
      const html = buildPurchaseOrderHtml(
        buildPurchaseOrderDocumentData(order, new Map()),
        'de',
      );
      expect(html).toContain('<div>Teststraße 5</div>');
      expect(html).toContain('<div>4020 Linz</div>');
      expect(html).toContain('<div>AT</div>');
      expect(html).toContain('<div>UID: ATU12345678</div>');
    });

    it('prints no empty line when the vendor has no address', () => {
      const built = buildPurchaseOrderDocumentData(
        {
          ...order,
          vendor: { name: 'V', email: null, own_customer_number: null },
        },
        new Map(),
      );
      const html = buildPurchaseOrderHtml(built, 'de');
      expect(html).not.toContain('<div></div>');
      expect(html).not.toContain('UID');
    });
  });
});
