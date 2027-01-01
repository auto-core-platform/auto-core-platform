import { OPERATION_TABLE } from './operation-table.js';

describe('tyre storage operation table', () => {
  it('requires desk rights for a swap and keeps it closed to TECH (AUT-4160, AUT-4182)', () => {
    expect(OPERATION_TABLE['TyreStorageController.swap']).toMatchObject({
      kind: 'protected',
      permissions: ['tyre.set.update', 'tyre.set.create'],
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

describe('tyre sets at other sites (AUT-4189)', () => {
  it('keeps the lookup to desk roles, so TECH gets a 403', () => {
    const entry = OPERATION_TABLE['TyreStorageController.elsewhere'];
    expect(entry).toMatchObject({
      kind: 'protected',
      permissions: ['tyre.set.read'],
      legacy: ['OWNER', 'ADMIN', 'SALES'],
    });
  });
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
    ['assign', 'tyre.set.update', true],
    ['release', 'tyre.set.update', true],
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

describe('tyre storage floor work (AUT-4182)', () => {
  it.each(['checkIn', 'checkOut', 'move', 'search', 'racks', 'binOccupancy'])(
    'lists TECH for TyreStorageController.%s',
    (handler) => {
      const entry = OPERATION_TABLE[`TyreStorageController.${handler}`];
      expect(entry.kind === 'protected' ? entry.legacy : []).toContain('TECH');
    },
  );

  it.each([
    'TyreStorageController.dispose',
    'TyreStorageController.billStorageFee',
    'TyreStorageController.remove',
    'TyreStorageController.create',
    'TyreStorageController.update',
    'TyreReceiptController.generate',
    'TyreReceiptController.addSignature',
    'TyreOutboundAssignmentController.assign',
    'TyreOutboundAssignmentController.release',
    'TyreMeasurementController.uploadStorageMedia',
  ])('keeps %s closed for TECH', (id) => {
    const entry = OPERATION_TABLE[id];
    expect(entry.kind === 'protected' ? entry.legacy : ['TECH']).not.toContain(
      'TECH',
    );
  });
});
