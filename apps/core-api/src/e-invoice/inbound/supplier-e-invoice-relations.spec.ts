import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma, SupplierEInvoiceReceipt } from '@prisma/client';
import {
  isAttachableReceipt,
  loadEInvoiceRelations,
} from './supplier-e-invoice-relations.js';

const receipt = (change: Partial<SupplierEInvoiceReceipt> = {}) =>
  ({
    status: 'VALID',
    invoice_number: 'RE-1',
    content: { lines: [] },
    findings: [],
    ...change,
  }) as unknown as SupplierEInvoiceReceipt;

describe('isAttachableReceipt (AUT-4302)', () => {
  it.each<[string, Partial<SupplierEInvoiceReceipt>, boolean]>([
    ['a checked file', {}, true],
    // Its currency, type and bank accounts were never checked.
    ['a valid file from before AUT-4302', { content: null }, false],
    ['a file that is not checked yet', { status: 'VALIDATION_PENDING' }, false],
    ['a file without a number', { invoice_number: null }, false],
    [
      'a credit note',
      { findings: [{ code: 'CREDIT_NOTE', severity: 'error' }] },
      false,
    ],
    [
      'a foreign currency',
      { findings: [{ code: 'FOREIGN_CURRENCY', severity: 'error' }] },
      false,
    ],
  ])('%s', (_name, change, expected) => {
    expect(isAttachableReceipt(receipt(change))).toBe(expected);
  });
});

describe('loadEInvoiceRelations (AUT-4302)', () => {
  const vendorOf = (id: string) => ({
    id,
    is_active: true,
    vat_id: 'ATU12345678',
    iban: null,
  });
  const readerOf = (activeBill: { id: string; vendor_id: string } | null) => {
    const findVendors = jest.fn(() => Promise.resolve([vendorOf('v-2')]));
    const findBills = jest.fn(() => Promise.resolve([]));
    const db = {
      vendor: {
        findMany: findVendors,
        findFirst: ({ where }: { where: { id: string } }) =>
          Promise.resolve(vendorOf(where.id)),
      },
      purchaseInvoice: {
        findMany: findBills,
        findFirst: () => Promise.resolve(activeBill),
      },
    } as unknown as Prisma.TransactionClient;
    return { db, findVendors, findBills };
  };
  const sent = receipt({
    id: 'r-1',
    tenant_id: 't-1',
    seller_vat_id: 'ATU12345678',
    seller_tax_number: '12 345/6789',
  });

  it('names the vendor of the active bill without a vendor search', async () => {
    const { db, findVendors, findBills } = readerOf({
      id: 'inv-1',
      vendor_id: 'v-1',
    });

    expect(await loadEInvoiceRelations(db, sent)).toMatchObject({
      activeBillId: 'inv-1',
      sellers: {
        suggestion: 'ONE',
        suggestedVendorId: 'v-1',
        isProvenByVatId: false,
        sellerVendorIds: ['v-1'],
      },
      vendor: { id: 'v-1' },
      sameSellerVendorIds: ['v-1'],
      existingBill: null,
    });
    expect(findVendors).not.toHaveBeenCalled();
    expect(findBills).not.toHaveBeenCalled();
  });

  it('searches the vendor without an active bill', async () => {
    const { db, findVendors } = readerOf(null);

    expect(await loadEInvoiceRelations(db, sent)).toMatchObject({
      activeBillId: null,
      sellers: { suggestedVendorId: 'v-2', isProvenByVatId: true },
      vendor: { id: 'v-2' },
    });
    expect(findVendors).toHaveBeenCalledTimes(1);
  });
});
