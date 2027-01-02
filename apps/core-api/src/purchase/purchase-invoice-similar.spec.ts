import { describe, expect, it, vi } from 'vitest';
import { PurchaseInvoiceStatus } from '@prisma/client';

import {
  compactVendorInvoiceNumber,
  findSimilarVendorInvoice,
} from './purchase-invoice-similar.js';

const bill = {
  id: 'inv-9',
  vendor_invoice_number: 'RE-2026/001',
  invoice_date: new Date('2026-09-01T00:00:00.000Z'),
  total_amount: 120,
};

function client() {
  return {
    purchaseInvoice: {
      findMany: vi.fn().mockResolvedValue([bill]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
  };
}

const find = (db: ReturnType<typeof client>, extra: object) =>
  findSimilarVendorInvoice(db as never, 'tenant-1', {
    vendorId: 'vendor-1',
    vendorInvoiceNumber: 'OTHER',
    ...extra,
  });

describe('similar vendor bill (AUT-3253)', () => {
  it.each([
    'RE 2026 001',
    'RE 2026/001',
    'RE2026001',
    'RE-2026-001',
    're.2026.001',
    'RE\u20112026\u2011001',
    'RE\u20132026\u2014001',
    'RE\u00ad2026\u2212001',
    'RE\u00a02026\u2215001',
  ])('treats %j like RE-2026/001', (value) => {
    expect(compactVendorInvoiceNumber(value)).toBe('re2026001');
  });

  it('keeps different digits different', () => {
    expect(compactVendorInvoiceNumber('RE-2026/0010')).not.toBe('re2026001');
  });

  it('returns date and amount of the bill that differs only in separators, scoped to tenant and vendor', async () => {
    const db = client();

    await expect(
      find(db, { vendorInvoiceNumber: 'RE 2026 001', excludeId: 'inv-1' }),
    ).resolves.toEqual({
      id: 'inv-9',
      vendorInvoiceNumber: 'RE-2026/001',
      invoiceDate: '2026-09-01T00:00:00.000Z',
      totalAmount: 120,
    });
    expect(db.purchaseInvoice.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      vendor_id: 'vendor-1',
      status: { not: PurchaseInvoiceStatus.CANCELLED },
      id: { not: 'inv-1' },
    });
  });

  it('also matches the same date and amount under another number', async () => {
    const db = client();
    db.purchaseInvoice.findFirst.mockResolvedValue(bill);

    await expect(
      find(db, { invoiceDate: '2026-09-01', amount: '120.00' }),
    ).resolves.toMatchObject({ id: 'inv-9' });
    expect(db.purchaseInvoice.findFirst.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      vendor_id: 'vendor-1',
      status: { not: PurchaseInvoiceStatus.CANCELLED },
      AND: [
        {
          invoice_date: {
            gte: new Date('2026-09-01T00:00:00.000Z'),
            lt: new Date('2026-09-02T00:00:00.000Z'),
          },
          OR: [{ total_amount: 120 }, { document_total: 120 }],
        },
      ],
    });
  });

  it.each([
    [{}],
    [{ invoiceDate: '2026-09-01', amount: '0' }],
    [{ invoiceDate: 'nope', amount: '120' }],
    [{ invoiceDate: '2026-09-01', amount: 'Infinity' }],
  ])('finds nothing without a usable date and amount (%j)', async (extra) => {
    const db = client();

    await expect(find(db, extra)).resolves.toBeNull();
    expect(db.purchaseInvoice.findFirst).not.toHaveBeenCalled();
  });
});
