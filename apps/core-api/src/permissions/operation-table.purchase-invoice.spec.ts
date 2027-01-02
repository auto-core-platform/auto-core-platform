import { describe, expect, it } from 'vitest';
import { OPERATION_TABLE } from './operation-table.js';

function legacyRoles(handler: string): readonly string[] {
  const entry = OPERATION_TABLE[`PurchaseInvoiceController.${handler}`];
  return entry.kind === 'protected' ? entry.legacy : [];
}

describe('purchase invoice role matrix (AUT-1521, AUT-3257)', () => {
  it.each([
    'findAll',
    'cappedCount',
    'summary',
    'duplicateCheck',
    'taxPolicy',
    'findOne',
    'downloadDocument',
    'create',
    'update',
    'uploadDocument',
    'copyAsDraft',
    'remove',
    'removeLine',
    'post',
    'cancel',
    'counterEntry',
    'pay',
    'cancelPayment',
    'assignLegalEntity',
  ])('admits ACCOUNTING on %s (AUT-3257)', (handler) => {
    expect(legacyRoles(handler)).toContain('ACCOUNTING');
  });

  it.each(['pay', 'cancelPayment'])(
    'keeps SALES out of %s (AUT-3257)',
    (handler) => {
      expect(legacyRoles(handler)).toEqual(['OWNER', 'ADMIN', 'ACCOUNTING']);
    },
  );

  it.each(['create', 'update', 'uploadDocument', 'copyAsDraft', 'post'])(
    'keeps SALES in %s',
    (handler) => {
      expect(legacyRoles(handler)).toContain('SALES');
    },
  );

  it.each(['post', 'pay', 'assignLegalEntity'])(
    'keeps DEMO out of %s',
    (handler) => {
      expect(legacyRoles(handler)).not.toContain('DEMO');
    },
  );

  it.each([
    ['upload', 'create'],
    ['validate', 'create'],
    ['createDraft', 'create'],
    ['attach', 'update'],
    ['findAll', 'findAll'],
    ['findOne', 'findOne'],
    ['getComparison', 'findOne'],
    ['getOriginal', 'findOne'],
    ['getXml', 'findOne'],
  ])(
    'gives %s of a received e-invoice the rights of %s (AUT-4301, AUT-4302)',
    (handler, purchaseHandler) => {
      expect(OPERATION_TABLE[`SupplierEInvoiceController.${handler}`]).toEqual(
        OPERATION_TABLE[`PurchaseInvoiceController.${purchaseHandler}`],
      );
    },
  );

  it('keeps TECH out of every purchase invoice operation', () => {
    for (const key of Object.keys(OPERATION_TABLE)) {
      if (key.startsWith('PurchaseInvoiceController.')) {
        expect(
          OPERATION_TABLE[key].kind === 'protected' &&
            OPERATION_TABLE[key].legacy,
        ).not.toContain('TECH');
      }
    }
  });
});
