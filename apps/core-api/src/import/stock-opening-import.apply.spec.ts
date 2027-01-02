import { describe, expect, it, vi } from 'vitest';
import {
  AuditLogAction,
  ImportRowAction,
  Prisma,
  TransactionType,
} from '@prisma/client';
import { ApplyRowStaleError } from './import-apply.errors.js';
import type { ImportApplyRow } from './import-type-handler.js';
import { applyStockOpeningRow } from './stock-opening-import.apply.js';

const payload = {
  part_id: 'part-1',
  site_id: 'site-1',
  location_id: 'loc-1',
  location_code: 'A-01',
  create_bin: false,
  cutover_date: '2026-12-31',
  unit_cost: '2.50',
  existing_quantity: '0.000',
  delta: '10.000',
};

function setup(posted: string | null, overrides: Record<string, unknown> = {}) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    inventoryTransaction: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({
        _sum: { quantity: posted === null ? null : new Prisma.Decimal(posted) },
        _min: { seq: posted === null ? null : 5n },
      }),
    },
    site: { findFirst: vi.fn().mockResolvedValue({ id: 'site-1' }) },
    storageLocation: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({
        id: 'loc-new',
        code: 'NEW',
        name: 'NEW',
        type: 'bin',
      }),
    },
    externalIdMapping: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
      upsert: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    importJobRow: { update: vi.fn().mockResolvedValue({}) },
  };
  const ledger = { recordTransactions: vi.fn().mockResolvedValue(undefined) };
  const audit = { writeEntityAudit: vi.fn().mockResolvedValue(undefined) };
  const ctx = {
    tenantId: 'tenant-1',
    job: { id: 'job-1', source_system: 'legacy', options_json: {} },
    actorUserId: 'user-1',
    audit,
    ledger,
  };
  const row = (extra: Record<string, unknown> = {}): ImportApplyRow => ({
    row_no: 2,
    action: ImportRowAction.CREATE,
    entity_id: null,
    external_id: 'S-1',
    normalized_json: { ...payload, ...overrides, ...extra },
  });
  return { tx, ledger, audit, ctx, row };
}

describe('applyStockOpeningRow', () => {
  it('posts the delta as INITIAL_BALANCE through the ledger service', async () => {
    const { tx, ctx, ledger, row } = setup(null);
    await applyStockOpeningRow(tx as never, ctx as never, row());
    expect(ledger.recordTransactions).toHaveBeenCalledTimes(1);
    const [params, client, options] = ledger.recordTransactions.mock.calls[0];
    expect(params[0]).toMatchObject({
      itemId: 'part-1',
      locationId: 'loc-1',
      type: TransactionType.INITIAL_BALANCE,
      referenceId: 'migration-opening:2026-12-31',
    });
    expect(params[0].quantity.toString()).toBe('10');
    expect(params[0].costBasis.toString()).toBe('2.5');
    expect(client).toBe(tx);
    expect(options).toEqual({ authorizedSiteIds: ['site-1'] });
  });

  it('creates the missing bin under the site before posting', async () => {
    const { tx, ctx, ledger, audit, row } = setup(null);
    await applyStockOpeningRow(
      tx as never,
      ctx as never,
      row({ location_id: null, create_bin: true, location_code: 'NEW' }),
    );
    expect(tx.storageLocation.create).toHaveBeenCalledTimes(1);
    expect(audit.writeEntityAudit).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      'user-1',
      'job-1',
      'StorageLocation',
      'loc-new',
      AuditLogAction.CREATE,
      null,
      expect.objectContaining({ code: 'NEW', type: 'bin' }),
    );
    expect(ledger.recordTransactions.mock.calls[0][0][0].locationId).toBe(
      'loc-new',
    );
  });

  it('turns a changed posted opening into a stale row', async () => {
    const { tx, ctx, ledger, row } = setup('4.000');
    await expect(
      applyStockOpeningRow(tx as never, ctx as never, row()),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
    expect(ledger.recordTransactions).not.toHaveBeenCalled();
  });

  it('turns a movement posted after the opening into a stale row', async () => {
    const { tx, ctx, ledger, row } = setup('4.000');
    tx.inventoryTransaction.count.mockResolvedValue(1);
    await expect(
      applyStockOpeningRow(
        tx as never,
        ctx as never,
        row({ existing_quantity: '4.000', delta: '6.000' }),
      ),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
    expect(tx.inventoryTransaction.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ seq: { gt: 5n }, item_id: 'part-1' }),
    });
    expect(ledger.recordTransactions).not.toHaveBeenCalled();
  });

  it('refuses the row when an opening of another date was booked since the dry run', async () => {
    const { tx, ctx, ledger, row } = setup(null);
    tx.inventoryTransaction.findMany.mockResolvedValue([
      {
        item_id: 'part-1',
        location_id: 'loc-1',
        type: TransactionType.INITIAL_BALANCE,
        reference_id: 'migration-opening:2026-11-30',
        quantity: '10',
        seq: 3n,
        reversal_of_transaction_id: null,
        movement_group_id: null,
      },
    ]);
    await expect(
      applyStockOpeningRow(tx as never, ctx as never, row()),
    ).rejects.toMatchObject({
      code: 'IMPORT_OPENING_OTHER_CUTOVER_DATE',
      params: { date: '2026-11-30' },
    });
    expect(tx.inventoryTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          item_id: 'part-1',
          location_id: 'loc-1',
        }),
      }),
    );
    expect(ledger.recordTransactions).not.toHaveBeenCalled();
  });

  it('writes no ledger entry for a zero delta', async () => {
    const { tx, ctx, ledger, row } = setup('10.000');
    await applyStockOpeningRow(
      tx as never,
      ctx as never,
      row({ existing_quantity: '10.000', delta: '0.000' }),
    );
    expect(ledger.recordTransactions).not.toHaveBeenCalled();
  });
});
