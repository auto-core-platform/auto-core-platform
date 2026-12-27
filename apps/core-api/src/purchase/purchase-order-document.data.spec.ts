import { describe, expect, it } from '@jest/globals';
import {
  buildPurchaseOrderDocumentData,
  buildPurchaseOrderEmail,
  firstVendorArticleNumbers,
  type PurchaseOrderDocumentData,
} from './purchase-order-document.data.js';
import { buildPurchaseOrderDocument } from './purchase-order-document.document.js';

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
  delivery: { name: 'Graz', street: null, zipCity: null },
  supplierNote: null,
  contact: null,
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

/** The printed blocks of the document as searchable text. */
const printed = (value: PurchaseOrderDocumentData, language: 'de' | 'en') =>
  JSON.stringify(
    buildPurchaseOrderDocument('tenant-a', value, language).snapshot.blocks,
  );

describe('purchase order document content (AUT-1568)', () => {
  it('renders header, vendor, lines with vendor article numbers, total and delivery', () => {
    const blocks = printed(data, 'de');
    expect(blocks).toContain('Bestellung PO-2026-0006');
    expect(blocks).toContain('Mahle Parts');
    expect(blocks).toContain('OX-123');
    expect(blocks).toContain('Gesamtsumme netto');
    expect(blocks).toContain('€ 18,00');
    expect(blocks).toContain('Liefertermin: nach Vereinbarung');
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
      const blocks = printed({ ...data, deliveryDate }, language);
      expect(blocks).toContain(expected);
    },
  );

  it.each([
    ['de', 'Unsere Kundennummer: K-4711'],
    ['en', 'Our customer no.: K-4711'],
  ] as const)(
    'prints our customer number at the vendor (%s, AUT-1831)',
    (language, expected) => {
      expect(printed(data, language)).toContain(expected);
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
    const blocks = printed(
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
    expect(blocks).toContain('"text":"Händler ums Eck"}');
    expect(blocks).not.toContain('Kundennummer:');
  });

  it('writes tenant-controlled text literally', () => {
    const blocks = printed(data, 'en');
    expect(blocks).toContain('Autohaus <Muster>');
    expect(blocks).toContain('Purchase order PO-2026-0006');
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

  it('AUT-3294: cancels only the units that did not arrive, also as a replacement part', () => {
    const catalog_item = { sku: 'S', name: 'N', unit: 'pcs' };
    const replacedBy = (new_item_id: string, quantity: number) => ({
      replacement_id: 'r1',
      new_item_id,
      quantity,
    });
    const cancelled = (received: number) =>
      buildPurchaseOrderDocumentData(
        {
          ...base,
          site: null,
          items: [
            {
              id: 'old',
              catalog_item_id: 'c1',
              quantity: 0,
              quantity_replaced: 10,
              quantity_received: 0,
              replaced_by: [replacedBy('new', 10)],
              unit_cost: 2,
              catalog_item,
            },
            {
              id: 'new',
              catalog_item_id: 'c2',
              quantity: 20,
              quantity_received: received,
              replaces: [{}],
              unit_cost: 1,
              catalog_item,
            },
          ],
        },
        new Map(),
        { kind: 'cancellation' },
      ).lines;

    expect(cancelled(20)[0].mark).toBeUndefined();
    expect(cancelled(5)[0].mark).toEqual({ kind: 'cancelled', open: '7,5' });
    expect(cancelled(0)[0].mark).toEqual({ kind: 'cancelled', open: '10' });
  });

  it('AUT-3294: prints a dash for a price the supplier did not have', () => {
    const [line] = buildPurchaseOrderDocumentData(
      { ...base, site: null, items: [{ ...base.items[0], id: 'a' }] },
      new Map(),
      {
        kind: 'change',
        changes: {
          marks: new Map([['a', { kind: 'changed', unitCostFrom: null }]]),
          removed: [],
        },
        removedItems: [],
      },
    ).lines;
    expect(line.mark).toEqual({ kind: 'changed', unitCostFrom: '–' });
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
      const blocks = printed(built, 'de');
      expect(blocks).toContain('12 Stk.');
      expect(blocks).toContain('20,5 l');
      expect(blocks).not.toContain('pcs');
      expect(blocks).not.toContain('20.5');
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
      const blocks = printed(
        buildPurchaseOrderDocumentData(order, new Map()),
        'de',
      );
      expect(blocks).toContain(
        String.raw`V\nTeststraße 5\n4020 Linz\nAT\nUID: ATU12345678`,
      );
    });

    it('prints no empty line when the vendor has no address', () => {
      const built = buildPurchaseOrderDocumentData(
        {
          ...order,
          vendor: { name: 'V', email: null, own_customer_number: null },
        },
        new Map(),
      );
      const blocks = printed(built, 'de');
      expect(blocks).toContain('"text":"V"');
      expect(blocks).not.toContain('UID');
    });
  });
});

describe('purchase order change and cancellation documents (AUT-3294)', () => {
  const marked: PurchaseOrderDocumentData = {
    ...data,
    lines: [
      {
        ...data.lines[0],
        mark: { kind: 'changed', quantityFrom: '55', unitCostFrom: '€ 4,00' },
      },
      { ...data.lines[1], mark: { kind: 'removed' } },
    ],
  };

  it('names a change in title, subject and the changed lines, in both languages', () => {
    const change = { ...marked, notice: 'change' as const };

    expect(printed(change, 'de')).toContain(
      'Änderung zu Bestellung PO-2026-0006',
    );
    expect(printed(change, 'de')).toContain(
      'Ölfilter – GEÄNDERT (Menge bisher 55, EK bisher € 4,00)',
    );
    expect(printed(change, 'de')).toContain('Luftfilter – ENTFÄLLT');
    expect(printed(change, 'en')).toContain(
      'Ölfilter – CHANGED (previous qty 55, previous unit cost € 4,00)',
    );
    expect(buildPurchaseOrderEmail(change, 'de').subject).toBe(
      'Änderung zu Bestellung PO-2026-0006 von Autohaus <Muster>',
    );
    expect(buildPurchaseOrderEmail(change, 'en').subject).toBe(
      'Change to purchase order PO-2026-0006 from Autohaus <Muster>',
    );
  });

  it('names a cancellation in subject and title, in both languages', () => {
    const cancelled = { ...data, notice: 'cancellation' as const };

    expect(buildPurchaseOrderEmail(cancelled, 'de').subject).toContain(
      'Storno zu Bestellung PO-2026-0006',
    );
    expect(buildPurchaseOrderEmail(cancelled, 'en').subject).toContain(
      'Cancellation of purchase order PO-2026-0006',
    );
    expect(printed(cancelled, 'en')).toContain(
      'Cancellation of purchase order PO-2026-0006',
    );
  });
});
