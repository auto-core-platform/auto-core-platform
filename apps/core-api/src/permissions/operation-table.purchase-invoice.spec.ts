import { OPERATION_TABLE } from './operation-table.js';

function legacyRoles(handler: string): readonly string[] {
  const entry = OPERATION_TABLE[`PurchaseInvoiceController.${handler}`];
  return entry.kind === 'protected' ? entry.legacy : [];
}

describe('purchase invoice role matrix (AUT-1521)', () => {
  it.each([
    'findAll',
    'cappedCount',
    'summary',
    'duplicateCheck',
    'taxPolicy',
    'findOne',
    'downloadDocument',
    'post',
    'cancel',
    'pay',
    'cancelPayment',
    'assignLegalEntity',
  ])('admits ACCOUNTING on %s', (handler) => {
    expect(legacyRoles(handler)).toContain('ACCOUNTING');
  });

  it.each([
    'create',
    'update',
    'uploadDocument',
    'copyAsDraft',
    'remove',
    'removeLine',
  ])('keeps ACCOUNTING out of %s', (handler) => {
    expect(legacyRoles(handler)).not.toContain('ACCOUNTING');
  });

  it.each(['post', 'pay', 'assignLegalEntity'])('keeps DEMO out of %s', (handler) => {
    expect(legacyRoles(handler)).not.toContain('DEMO');
  });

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
