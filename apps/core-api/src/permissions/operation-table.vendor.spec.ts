import { OPERATION_TABLE } from './operation-table.js';

function legacyRoles(controller: string, handler: string): readonly string[] {
  const entry = OPERATION_TABLE[`${controller}.${handler}`];
  return entry.kind === 'protected' ? entry.legacy : [];
}

describe('vendor role matrix (AUT-1826)', () => {
  it.each([
    'findAll',
    'cappedCount',
    'findOne',
    'update',
    'payablesByVendor',
    'getPayables',
    'getInvoices',
    'getArticles',
    'getOpenOrders',
    'getBankHistory',
  ])('admits ACCOUNTING on VendorController.%s', (handler) => {
    expect(legacyRoles('VendorController', handler)).toContain('ACCOUNTING');
  });

  it('admits ACCOUNTING on unbilled receipts', () => {
    expect(
      legacyRoles('VendorUnbilledController', 'getUnbilledReceipts'),
    ).toContain('ACCOUNTING');
  });

  it.each(['create', 'findDuplicates', 'remove'])(
    'keeps ACCOUNTING out of VendorController.%s',
    (handler) => {
      expect(legacyRoles('VendorController', handler)).not.toContain(
        'ACCOUNTING',
      );
    },
  );

  it('keeps DEMO and TECH out of vendor writes', () => {
    for (const handler of ['create', 'update', 'remove']) {
      const roles = legacyRoles('VendorController', handler);
      expect(roles).not.toContain('DEMO');
      expect(roles).not.toContain('TECH');
    }
  });
});
