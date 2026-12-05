import { OPERATION_TABLE } from './operation-table.js';

describe('tyre storage operation table', () => {
  it.each(['create', 'checkIn'])(
    'refuses TyreStorageController.%s when the tenant business state blocks writes',
    (handler) => {
      const entry = OPERATION_TABLE[`TyreStorageController.${handler}`];
      expect(entry).toMatchObject({ kind: 'protected' });
      expect(entry.kind === 'protected' ? entry.checks : []).toContain(
        'business_state',
      );
    },
  );

  it.each(['generate', 'addSignature'])(
    'refuses TyreReceiptController.%s when the tenant business state blocks writes',
    (handler) => {
      const entry = OPERATION_TABLE[`TyreReceiptController.${handler}`];
      expect(entry).toMatchObject({ kind: 'protected' });
      expect(entry.kind === 'protected' ? entry.checks : []).toContain(
        'business_state',
      );
    },
  );
});

describe('tyre prepare operation table (AUT-1137)', () => {
  it.each([
    ['prepareList', 'tyre.set.read'],
    ['tickPreparation', 'tyre.set.inspect'],
    ['untickPreparation', 'tyre.set.inspect'],
  ])(
    'maps TyreStorageController.%s to %s without a new key',
    (handler, key) => {
      const entry = OPERATION_TABLE[`TyreStorageController.${handler}`];
      expect(entry).toMatchObject({ kind: 'protected', permissions: [key] });
      expect(entry.kind === 'protected' ? entry.legacy : []).toEqual(
        handler === 'prepareList'
          ? expect.not.arrayContaining(['TECH'])
          : expect.arrayContaining(['TECH']),
      );
    },
  );
});
