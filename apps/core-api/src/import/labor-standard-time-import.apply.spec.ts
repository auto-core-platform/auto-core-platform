import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportEntityType, ImportRowAction, Prisma } from '@prisma/client';
import { ApplyRowStaleError } from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { applyStandardTimeImportRow } from './labor-standard-time-import.apply.js';

function createTxMock() {
  return {
    laborOperation: { findFirst: vi.fn() },
    laborFitment: {
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    externalIdMapping: { create: vi.fn(), upsert: vi.fn() },
    importJobRow: { update: vi.fn() },
  };
}

const audit = { writeEntityAudit: vi.fn() } as unknown as ImportAuditWriter;
const ctx = {
  tenantId: 'tenant-1',
  job: { id: 'job-1', source_system: 'synthetic:src', options_json: {} },
  actorUserId: 'user-1',
  audit,
};
const asTx = (tx: ReturnType<typeof createTxMock>) =>
  tx as unknown as Prisma.TransactionClient;

const payload = {
  external_id: 'ST-1',
  labor_operation_id: 'op-1',
  make: 'Example Make',
  model: 'Model A',
  year_from: 2010,
  year_to: 2015,
  engine_code: null,
  standard_aw: 1.5,
};

describe('labor standard time import apply', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a fitment of the tenant operation with its external id mapping', async () => {
    const tx = createTxMock();
    tx.laborOperation.findFirst.mockResolvedValue({ id: 'op-1' });
    tx.laborFitment.create.mockResolvedValue({
      id: 'f1',
      ...payload,
      standard_aw: new Prisma.Decimal('1.5'),
    });
    await applyStandardTimeImportRow(asTx(tx), ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'ST-1',
      normalized_json: payload,
    });
    expect(tx.laborOperation.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'op-1' },
      select: { id: true },
    });
    const { data } = tx.laborFitment.create.mock.calls[0][0];
    expect(data).toMatchObject({
      tenant_id: 'tenant-1',
      labor_operation_id: 'op-1',
      model: 'Model A',
      year_from: 2010,
    });
    expect(String(data.standard_aw)).toBe('1.5');
    expect(tx.externalIdMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          entity_type: ImportEntityType.LABOR_STANDARD_TIME,
          external_id: 'ST-1',
          entity_id: 'f1',
        }),
      }),
    );
  });

  it('refuses a create that another job made overlapping', async () => {
    const tx = createTxMock();
    tx.laborOperation.findFirst.mockResolvedValue({ id: 'op-1' });
    tx.laborFitment.findMany.mockResolvedValue([
      { ...payload, id: 'other', year_from: 2014, year_to: 2018 },
    ]);
    await expect(
      applyStandardTimeImportRow(asTx(tx), ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'ST-1',
        normalized_json: payload,
      }),
    ).rejects.toMatchObject({ code: 'IMPORT_LABOR_FITMENT_OVERLAP' });
    expect(tx.laborFitment.create).not.toHaveBeenCalled();
  });

  const updateRow = {
    row_no: 1,
    action: ImportRowAction.UPDATE,
    entity_id: 'f1',
    external_id: 'ST-1',
    normalized_json: payload,
  };
  const other = { ...payload, id: 'other', year_from: 2014, year_to: 2018 };

  it('refuses to fill a timeless fitment that would overlap a stored time', async () => {
    const tx = createTxMock();
    tx.laborFitment.findFirst.mockResolvedValue({
      ...payload,
      id: 'f1',
      labor_operation_id: 'op-1',
      standard_aw: null,
    });
    tx.laborFitment.findMany.mockResolvedValue([other]);
    await expect(
      applyStandardTimeImportRow(asTx(tx), ctx, updateRow),
    ).rejects.toMatchObject({ code: 'IMPORT_LABOR_FITMENT_OVERLAP' });
    expect(tx.laborFitment.update).not.toHaveBeenCalled();
  });

  it('still changes a time that already overlaps, so it can be corrected', async () => {
    const tx = createTxMock();
    const stored = {
      ...payload,
      id: 'f1',
      standard_aw: new Prisma.Decimal('1'),
    };
    tx.laborFitment.findFirst.mockResolvedValue(stored);
    tx.laborFitment.findMany.mockResolvedValue([other]);
    tx.laborFitment.update.mockResolvedValue(stored);
    await applyStandardTimeImportRow(asTx(tx), ctx, updateRow);
    expect(tx.laborFitment.update).toHaveBeenCalledWith({
      where: { id: 'f1' },
      data: { standard_aw: expect.anything() },
    });
  });

  it('fails a create whose operation is gone', async () => {
    const tx = createTxMock();
    tx.laborOperation.findFirst.mockResolvedValue(null);
    await expect(
      applyStandardTimeImportRow(asTx(tx), ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'ST-1',
        normalized_json: payload,
      }),
    ).rejects.toThrow(ApplyRowStaleError);
    expect(tx.laborFitment.create).not.toHaveBeenCalled();
  });

  it('updates only the time inside the tenant and never deletes', async () => {
    const tx = createTxMock();
    const stored = {
      id: 'f1',
      ...payload,
      standard_aw: new Prisma.Decimal('1'),
    };
    tx.laborFitment.findFirst.mockResolvedValue(stored);
    tx.laborFitment.update.mockResolvedValue({
      ...stored,
      standard_aw: new Prisma.Decimal('1.5'),
    });
    await applyStandardTimeImportRow(asTx(tx), ctx, {
      row_no: 1,
      action: ImportRowAction.UPDATE,
      entity_id: 'f1',
      external_id: 'ST-1',
      normalized_json: payload,
    });
    expect(tx.laborFitment.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'f1' },
    });
    const { data } = tx.laborFitment.update.mock.calls[0][0];
    expect(Object.keys(data)).toEqual(['standard_aw']);
    expect(tx.laborFitment.delete).not.toHaveBeenCalled();
    expect(tx.laborFitment.deleteMany).not.toHaveBeenCalled();
  });

  it('fails a stale update whose fitment is gone', async () => {
    const tx = createTxMock();
    tx.laborFitment.findFirst.mockResolvedValue(null);
    await expect(
      applyStandardTimeImportRow(asTx(tx), ctx, {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'f1',
        external_id: 'ST-1',
        normalized_json: payload,
      }),
    ).rejects.toThrow(ApplyRowStaleError);
  });
});
