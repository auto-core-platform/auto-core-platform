import { describe, expect, it } from '@jest/globals';
import {
  buildPurchaseOrderEmail,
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
    accountNumber: 'K-4711',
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
};

describe('purchase order document layout (AUT-1568)', () => {
  it('renders header, vendor, lines with vendor article numbers, total and delivery', () => {
    const html = buildPurchaseOrderHtml(data, 'de');
    expect(html).toContain('Bestellung PO-2026-0006');
    expect(html).toContain('Mahle Parts');
    expect(html).toContain('OX-123');
    expect(html).toContain('Gesamtsumme netto: € 18,00');
    expect(html).toContain('Liefertermin');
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
