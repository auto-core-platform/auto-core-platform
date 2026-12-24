import { OPERATION_TABLE } from './operation-table.js';

describe('tyre storage operation table', () => {
  it('requires all three rights of a swap and keeps it closed to TECH (AUT-4160)', () => {
    expect(OPERATION_TABLE['TyreStorageController.swap']).toMatchObject({
      kind: 'protected',
      permissions: [
        'tyre.set.check_out',
        'tyre.set.check_in',
        'tyre.set.create',
      ],
      legacy: ['OWNER', 'ADMIN', 'SALES'],
    });
  });

  it.each(['create', 'checkIn', 'swap'])(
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
    ['prepareList', 'tyre.set.detail.read'],
    ['tickPreparation', 'tyre.set.inspect'],
    ['untickPreparation', 'tyre.set.inspect'],
  ])(
    'maps TyreStorageController.%s to %s without a new key',
    (handler, key) => {
      const entry = OPERATION_TABLE[`TyreStorageController.${handler}`];
      expect(entry).toMatchObject({ kind: 'protected', permissions: [key] });
      // prepareList is @MechanicAccessible, so the matrix lists TECH (AUT-2493); customerName is projected away.
      expect(entry.kind === 'protected' ? entry.legacy : []).toEqual(
        expect.arrayContaining(['TECH']),
      );
    },
  );
});

describe('tyre outbound assignment operation table (AUT-2440)', () => {
  it.each([
    ['listPickable', 'tyre.set.read', false],
    ['getForOrder', 'tyre.set.read', false],
    ['assign', 'tyre.set.check_out', true],
    ['release', 'tyre.set.check_out', true],
  ])(
    'maps TyreOutboundAssignmentController.%s to %s for desk roles only',
    (handler, key, writes) => {
      const entry =
        OPERATION_TABLE[`TyreOutboundAssignmentController.${handler}`];
      expect(entry).toMatchObject({ kind: 'protected', permissions: [key] });
      if (entry.kind !== 'protected') return;
      expect(entry.legacy).not.toContain('TECH');
      expect(entry.checks.includes('business_state')).toBe(writes);
    },
  );
});
