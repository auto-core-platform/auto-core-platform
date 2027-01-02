import { describe, expect, it } from 'vitest';
import { assertClosedExportPeriod } from './accounting-export/accounting-export-period.js';
import { asMember } from './closing-permission.spec.support.js';
import { createFinanceFakeTx } from './legal-entity-finance-settings.spec.support.js';
import { loadExportLockDate } from './legal-entity-finance-settings.helpers.js';

const NOV_30 = new Date('2026-11-30T23:59:59.999Z');
const DEC_18 = new Date('2026-12-18T23:59:59.999Z');
const NOV_01 = new Date('2026-11-01T23:59:59.999Z');

/** Entity A is the oldest (primary), B the second one. */
const ENTITIES = [{ id: 'entity-a' }, { id: 'entity-b' }];

type Row = {
  legal_entity_id: string;
  invoice_prefix: string;
  lock_date: Date | null;
};

function entityRows(a: Date | null, b: Date | null): Row[] {
  return [
    { legal_entity_id: 'entity-a', invoice_prefix: 'RE-', lock_date: a },
    { legal_entity_id: 'entity-b', invoice_prefix: 'RE2-', lock_date: b },
  ];
}

describe('loadExportLockDate (AUT-2881)', () => {
  it.each([
    ['only A locked', entityRows(NOV_30, null), NOV_30, null],
    ['only B locked', entityRows(null, DEC_18), null, DEC_18],
    ['both locked differently', entityRows(NOV_30, DEC_18), NOV_30, DEC_18],
  ])('%s: each entity reports its own date', async (_name, rows, a, b) => {
    const { tx } = createFinanceFakeTx({
      tenantId: 't-1',
      entities: ENTITIES,
      entityRows: rows,
      tenantLockDate: NOV_30,
    });
    await expect(loadExportLockDate(tx, 't-1', 'entity-a')).resolves.toEqual(a);
    await expect(loadExportLockDate(tx, 't-1', 'entity-b')).resolves.toEqual(b);
  });

  describe('legacy data with a lock on tenant level only (no entity row yet)', () => {
    it('the primary entity falls back to the tenant-wide lock', async () => {
      const { tx } = createFinanceFakeTx({
        tenantId: 't-1',
        entities: ENTITIES,
        tenantLockDate: NOV_30,
      });
      await expect(loadExportLockDate(tx, 't-1', 'entity-a')).resolves.toEqual(
        NOV_30,
      );
    });

    it('another entity has no lock yet', async () => {
      const { tx } = createFinanceFakeTx({
        tenantId: 't-1',
        entities: ENTITIES,
        tenantLockDate: NOV_30,
      });
      await expect(
        loadExportLockDate(tx, 't-1', 'entity-b'),
      ).resolves.toBeNull();
    });
  });

  describe('tenant isolation', () => {
    it('ignores the rows and the tenant-wide lock of another tenant', async () => {
      // Tenant 2 holds the entities, rows and lock; tenant 1 asks and must see nothing.
      const { tx } = createFinanceFakeTx({
        tenantId: 't-2',
        entities: ENTITIES,
        entityRows: entityRows(NOV_01, DEC_18),
        tenantLockDate: NOV_30,
      });
      await expect(
        loadExportLockDate(tx, 't-1', 'entity-a'),
      ).resolves.toBeNull();
      await expect(
        loadExportLockDate(tx, 't-1', 'entity-b'),
      ).resolves.toBeNull();
    });

    it('scopes every read of the fallback path to the tenant', async () => {
      const { tx } = createFinanceFakeTx({
        tenantId: 't-1',
        entities: ENTITIES,
        tenantLockDate: NOV_30,
      });
      await loadExportLockDate(tx, 't-1', 'entity-a');
      for (const read of [
        tx.legalEntityFinanceSettings.findFirst,
        tx.legalEntity.findFirst,
        tx.financeSettings.findFirst,
      ]) {
        expect(read).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ tenant_id: 't-1' }),
          }),
        );
      }
    });
  });

  it('AUT-4900: a month in closing stays closed for the export file, also for accounting', async () => {
    const { tx } = createFinanceFakeTx({
      tenantId: 't-1',
      entities: ENTITIES,
      entityRows: [
        {
          legal_entity_id: 'entity-a',
          invoice_prefix: 'RE-',
          lock_date: NOV_30,
          closing_date: new Date('2026-12-31T00:00:00.000Z'),
        },
      ],
    });
    const lockDate = await asMember('ACCOUNTING', () =>
      loadExportLockDate(tx, 't-1', 'entity-a'),
    );

    expect(() =>
      assertClosedExportPeriod(new Date('2026-12-31'), lockDate),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'EXPORT_PERIOD_NOT_CLOSED' }),
      }),
    );
    expect(() =>
      assertClosedExportPeriod(new Date('2026-11-30'), lockDate),
    ).not.toThrow();
  });
});
