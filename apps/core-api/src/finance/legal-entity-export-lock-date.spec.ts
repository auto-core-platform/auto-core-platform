import { loadExportLockDate } from './legal-entity-finance-settings.helpers.js';

type Db = Parameters<typeof loadExportLockDate>[0];

const NOV_30 = new Date('2026-11-30T23:59:59.999Z');
const DEC_18 = new Date('2026-12-18T23:59:59.999Z');

/** Two entities: A is the oldest (primary), B the second one. */
function fakeDb(options: {
  entityRows: Record<string, Date | null>;
  tenantWide: Date | null;
}) {
  const db = {
    legalEntity: { findFirst: jest.fn(async () => ({ id: 'entity-a' })) },
    legalEntityFinanceSettings: {
      findFirst: jest.fn(
        async ({ where }: { where: { legal_entity_id: string } }) =>
          where.legal_entity_id in options.entityRows
            ? { lock_date: options.entityRows[where.legal_entity_id] }
            : null,
      ),
    },
    financeSettings: {
      findFirst: jest.fn(async () => ({ lock_date: options.tenantWide })),
    },
  };
  return db as unknown as Db & typeof db;
}

describe('loadExportLockDate (AUT-2881)', () => {
  it('only A locked: B stays open and A reports its own date', async () => {
    const db = fakeDb({
      entityRows: { 'entity-a': NOV_30, 'entity-b': null },
      tenantWide: NOV_30,
    });
    await expect(loadExportLockDate(db, 't-1', 'entity-b')).resolves.toBeNull();
    await expect(loadExportLockDate(db, 't-1', 'entity-a')).resolves.toEqual(
      NOV_30,
    );
  });

  it('only B locked: B reports its own date, A stays open', async () => {
    const db = fakeDb({
      entityRows: { 'entity-a': null, 'entity-b': DEC_18 },
      tenantWide: null,
    });
    await expect(loadExportLockDate(db, 't-1', 'entity-b')).resolves.toEqual(
      DEC_18,
    );
    await expect(loadExportLockDate(db, 't-1', 'entity-a')).resolves.toBeNull();
  });

  it('scopes every read to the tenant', async () => {
    const db = fakeDb({ entityRows: { 'entity-b': DEC_18 }, tenantWide: null });
    await loadExportLockDate(db, 't-1', 'entity-b');
    expect(db.legalEntityFinanceSettings.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't-1', legal_entity_id: 'entity-b' },
      }),
    );
  });

  describe('legacy data with a lock on tenant level only (no entity row yet)', () => {
    it('the primary entity falls back to the tenant-wide lock', async () => {
      const db = fakeDb({ entityRows: {}, tenantWide: NOV_30 });
      await expect(loadExportLockDate(db, 't-1', 'entity-a')).resolves.toEqual(
        NOV_30,
      );
      expect(db.financeSettings.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tenant_id: 't-1' } }),
      );
    });

    it('another entity has no lock yet, like bookings', async () => {
      const db = fakeDb({ entityRows: {}, tenantWide: NOV_30 });
      await expect(
        loadExportLockDate(db, 't-1', 'entity-b'),
      ).resolves.toBeNull();
    });
  });
});
