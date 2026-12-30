import { describe, expect, it } from '@jest/globals';
import type { SupplierEInvoiceReceipt } from '@prisma/client';
import { isAttachableReceipt } from './supplier-e-invoice-relations.js';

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
