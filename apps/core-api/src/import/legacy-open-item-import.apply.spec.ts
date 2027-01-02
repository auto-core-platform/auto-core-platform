import { describe, expect, it, vi } from 'vitest';
import { ImportRowAction, Prisma } from '@prisma/client';
import { ApplyRowStaleError } from './import-apply.errors.js';
import { ImportAuditWriter } from './import-audit.writer.js';
import {
  applyLegacyOpenItemRow,
  firstInstalmentDate,
  publishOpenItemSnapshot,
} from './legacy-open-item-import.apply.js';
import type { NormalizedOpenItemRow } from './legacy-open-item-import.logic.js';

const ITEM: NormalizedOpenItemRow = {
  external_id: 'OI001',
  document_external_id: 'H001',
  customer_external_id: 'C001',
  customer_id: 'customer-1',
  legal_entity_code: 'SELLER_A',
  legal_entity_id: 'entity-1',
  site_code: null,
  item_type: 'INVOICE',
  doc_no: 'OLD-001',
  doc_date: '2026-09-30',
  due_date: '2026-10-14',
  currency: 'EUR',
  original_amount: '120.00',
  remaining_amount: '70.00',
  balance_as_of: '2026-11-01',
  instalments: [],
  legal_hold: false,
};

function makeTx(
  existing: { id: string; payload_sha256: string } | null,
  country: 'AT' | 'DE' = 'AT',
) {
  const created: Prisma.LegacyDocumentUncheckedCreateInput[] = [];
  const tx = {
    importJob: {
      findFirst: vi.fn().mockResolvedValue({ migration_run_id: 'run-1' }),
    },
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'customer-1' }) },
    legacyDocument: {
      findFirst: vi.fn().mockResolvedValue(existing),
      create: vi.fn(
        async ({
          data,
        }: {
          data: Prisma.LegacyDocumentUncheckedCreateInput;
        }) => {
          created.push(data);
          return { id: 'doc-1' };
        },
      ),
      updateMany: vi.fn().mockResolvedValue({ count: 3 }),
      aggregate: vi.fn().mockResolvedValue({
        _sum: { remaining_amount: new Prisma.Decimal('58') },
        _count: { _all: 2 },
      }),
    },
    legalEntity: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    importJobRow: { update: vi.fn().mockResolvedValue({}) },
    migrationRun: {
      findFirst: vi.fn().mockResolvedValue({
        legal_entity_id: 'entity-1',
        legal_entity: { country_iso: country },
        manifest_json: {
          kind: 'open_items_snapshot',
          open_items_as_of: ITEM.balance_as_of,
        },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    invoice: { create: vi.fn() },
    payment: { create: vi.fn() },
    invoiceSettlement: { create: vi.fn() },
  };
  return { tx, created };
}

const audit = {
  writeEntityAudit: vi.fn().mockResolvedValue(undefined),
} as unknown as ImportAuditWriter;

const ctx = {
  tenantId: 'tenant-a',
  job: { id: 'job-1', source_system: 'legacy-dms', options_json: {} },
  actorUserId: 'user-1',
  audit,
};

const row = {
  row_no: 2,
  action: ImportRowAction.CREATE,
  entity_id: null,
  external_id: 'OI001',
  normalized_json: ITEM as unknown as Prisma.JsonObject,
};

describe('applyLegacyOpenItemRow', () => {
  it('stores one OPEN_ITEM legacy document and never touches invoices or payments', async () => {
    const { tx, created } = makeTx(null);
    await applyLegacyOpenItemRow(
      tx as unknown as Prisma.TransactionClient,
      ctx,
      row,
    );
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      doc_type: 'OPEN_ITEM',
      origin: 'PRIOR_SYSTEM',
      migration_run_id: 'run-1',
      customer_id: 'customer-1',
      legal_hold: false,
    });
    expect((created[0].remaining_amount as Prisma.Decimal).toString()).toBe(
      '70',
    );
    expect((created[0].gross_total as Prisma.Decimal).toString()).toBe('120');
    expect(created[0].retain_until).toEqual(
      new Date('2033-12-31T00:00:00.000Z'),
    );
    expect(tx.invoice.create).not.toHaveBeenCalled();
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.invoiceSettlement.create).not.toHaveBeenCalled();
  });

  it('keeps the open item of a German company one year longer', async () => {
    const { tx, created } = makeTx(null, 'DE');
    await applyLegacyOpenItemRow(
      tx as unknown as Prisma.TransactionClient,
      ctx,
      row,
    );
    expect(created[0].retain_until).toEqual(
      new Date('2034-12-31T00:00:00.000Z'),
    );
  });

  it('treats an identical replay as a no-op and a changed row as stale', async () => {
    const first = makeTx(null);
    await applyLegacyOpenItemRow(
      first.tx as unknown as Prisma.TransactionClient,
      ctx,
      row,
    );
    const sha = (
      first.tx.legacyDocument.create.mock.calls[0][0] as {
        data: { payload_sha256: string };
      }
    ).data.payload_sha256;

    const replay = makeTx({ id: 'doc-1', payload_sha256: sha });
    await applyLegacyOpenItemRow(
      replay.tx as unknown as Prisma.TransactionClient,
      ctx,
      row,
    );
    expect(replay.tx.legacyDocument.create).not.toHaveBeenCalled();

    const changed = makeTx({ id: 'doc-1', payload_sha256: 'f'.repeat(64) });
    await expect(
      applyLegacyOpenItemRow(
        changed.tx as unknown as Prisma.TransactionClient,
        ctx,
        row,
      ),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
  });

  it.each([
    ['legal entity', { legal_entity_id: 'entity-2' }],
    ['snapshot date', { balance_as_of: '2026-01-01' }],
  ])('refuses a row whose %s differs from the run', async (_name, change) => {
    const { tx } = makeTx(null);
    await expect(
      applyLegacyOpenItemRow(tx as unknown as Prisma.TransactionClient, ctx, {
        ...row,
        normalized_json: { ...ITEM, ...change },
      }),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
    expect(tx.legacyDocument.create).not.toHaveBeenCalled();
  });

  it('refuses a row whose customer vanished since the preview', async () => {
    const { tx } = makeTx(null);
    tx.customer.findFirst.mockResolvedValue(null);
    await expect(
      applyLegacyOpenItemRow(
        tx as unknown as Prisma.TransactionClient,
        ctx,
        row,
      ),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
    expect(tx.legacyDocument.create).not.toHaveBeenCalled();
  });
});

describe('publishOpenItemSnapshot', () => {
  it('supersedes older snapshots of the legal entity and keeps them', async () => {
    const { tx } = makeTx(null);
    await publishOpenItemSnapshot(
      tx as unknown as Prisma.TransactionClient,
      'tenant-a',
      'run-2',
    );
    expect(tx.legacyDocument.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: 'tenant-a',
        doc_type: 'OPEN_ITEM',
        legal_entity_id: 'entity-1',
        migration_run_id: { not: 'run-2' },
        migration_run: { is: { status: 'APPLIED' } },
        superseded_by_run_id: null,
      }),
      data: { superseded_by_run_id: 'run-2' },
    });
    expect(tx.migrationRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: 'APPLIED',
          manifest_json: expect.objectContaining({ control_sum: '58.00' }),
        },
      }),
    );
    expect(tx.legalEntity.updateMany).toHaveBeenCalledWith({
      where: { id: 'entity-1', tenant_id: 'tenant-a' },
      data: { updatedAt: expect.any(Date) },
    });
  });

  it('names the balance day on the first publish only (AUT-2985)', async () => {
    const { tx } = makeTx(null);
    const publish = () =>
      publishOpenItemSnapshot(
        tx as unknown as Prisma.TransactionClient,
        'tenant-a',
        'run-2',
      );
    await expect(publish()).resolves.toEqual({ asOf: ITEM.balance_as_of });
    expect(tx.migrationRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'run-2',
          tenant_id: 'tenant-a',
          status: { not: 'APPLIED' },
        },
      }),
    );
    tx.migrationRun.updateMany.mockResolvedValue({ count: 0 });
    await expect(publish()).resolves.toBeNull();
  });

  it('refuses to publish when visible rows differ from the control sum', async () => {
    const { tx } = makeTx(null);
    tx.legacyDocument.aggregate
      .mockResolvedValueOnce({
        _sum: { remaining_amount: new Prisma.Decimal('58') },
        _count: { _all: 20000 },
      })
      .mockResolvedValueOnce({
        _sum: { remaining_amount: new Prisma.Decimal('30') },
        _count: { _all: 11100 },
      });
    await expect(
      publishOpenItemSnapshot(
        tx as unknown as Prisma.TransactionClient,
        'tenant-a',
        'run-2',
      ),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
    expect(tx.migrationRun.updateMany).not.toHaveBeenCalled();
  });
});

it('stores the earliest instalment due date, null without instalments', () => {
  expect(
    firstInstalmentDate([
      { due_date: '2026-12-15', remaining_amount: '300.00' },
      { due_date: '2026-11-15', remaining_amount: '300.00' },
    ]),
  ).toEqual(new Date('2026-11-15T00:00:00.000Z'));
  expect(firstInstalmentDate([])).toBeNull();
  expect(
    firstInstalmentDate([
      { due_date: '2026-11-15', remaining_amount: '0.00' },
      { due_date: '2026-12-15', remaining_amount: '600.00' },
    ]),
  ).toEqual(new Date('2026-12-15T00:00:00.000Z'));
});
