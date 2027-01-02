import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportEntityType, ImportRowAction, Prisma } from '@prisma/client';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { applyLaborPriceGroupImportRow } from './labor-price-group-import.apply.js';

function createTxMock() {
  return {
    laborPriceGroup: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    externalIdMapping: { create: vi.fn(), upsert: vi.fn() },
    laborPriceGroupRate: { create: vi.fn(), upsert: vi.fn() },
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

describe('labor price group import apply', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a group in the tenant with its external id mapping', async () => {
    const tx = createTxMock();
    tx.laborPriceGroup.create.mockResolvedValue({
      id: 'g1',
      code: 'SYN-A',
      name: 'Synthetic rate',
      hourly_rate: new Prisma.Decimal('95.5'),
      is_active: true,
    });
    await applyLaborPriceGroupImportRow(asTx(tx), ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'PG-1',
      normalized_json: {
        external_id: 'PG-1',
        code: 'SYN-A',
        name: 'Synthetic rate',
        hourly_rate: 95.5,
      },
    });
    const { data } = tx.laborPriceGroup.create.mock.calls[0][0];
    expect(data).toMatchObject({
      tenant_id: 'tenant-1',
      code: 'SYN-A',
      is_active: true,
    });
    expect(String(data.hourly_rate)).toBe('95.5');
    expect(tx.externalIdMapping.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        entity_type: ImportEntityType.LABOR_PRICE_GROUP,
        external_id: 'PG-1',
        entity_id: 'g1',
      }),
    });
  });

  it('updates only inside the tenant and never deletes', async () => {
    const tx = createTxMock();
    const stored = {
      id: 'g1',
      code: 'SYN-A',
      name: 'Old',
      hourly_rate: new Prisma.Decimal('90'),
      is_active: true,
      tenant_id: 'tenant-1',
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      rates: [],
    };
    tx.laborPriceGroup.findFirst.mockResolvedValue(stored);
    tx.laborPriceGroup.update.mockResolvedValue({ ...stored, name: 'New' });
    await applyLaborPriceGroupImportRow(asTx(tx), ctx, {
      row_no: 1,
      action: ImportRowAction.UPDATE,
      entity_id: 'g1',
      external_id: 'PG-1',
      normalized_json: { external_id: 'PG-1', name: 'New', hourly_rate: 90 },
    });
    expect(tx.laborPriceGroup.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'g1' },
      include: { rates: true },
    });
    expect(tx.laborPriceGroup.update).toHaveBeenCalledTimes(1);
    expect(tx.laborPriceGroupRate.upsert).not.toHaveBeenCalled();
    expect(tx.laborPriceGroup.delete).not.toHaveBeenCalled();
    expect(tx.laborPriceGroup.deleteMany).not.toHaveBeenCalled();
  });

  it('records an imported rate change as a rate row so it is not ignored', async () => {
    const tx = createTxMock();
    const stored = {
      id: 'g1',
      code: 'SYN-A',
      name: 'Old',
      hourly_rate: new Prisma.Decimal('90'),
      is_active: true,
      tenant_id: 'tenant-1',
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      rates: [],
    };
    tx.laborPriceGroup.findFirst.mockResolvedValue(stored);
    tx.laborPriceGroup.update.mockResolvedValue({ ...stored, hourly_rate: 99 });
    await applyLaborPriceGroupImportRow(asTx(tx), ctx, {
      row_no: 1,
      action: ImportRowAction.UPDATE,
      entity_id: 'g1',
      external_id: 'PG-1',
      normalized_json: { external_id: 'PG-1', name: 'Old', hourly_rate: 99 },
    });
    expect(tx.laborPriceGroupRate.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          hourly_rate: new Prisma.Decimal(99),
        }),
      }),
    );
    expect(tx.laborPriceGroupRate.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ hourly_rate: stored.hourly_rate }),
    });
  });

  it('fails a stale update whose group is gone', async () => {
    const tx = createTxMock();
    tx.laborPriceGroup.findFirst.mockResolvedValue(null);
    await expect(
      applyLaborPriceGroupImportRow(asTx(tx), ctx, {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'g1',
        external_id: 'PG-1',
        normalized_json: { external_id: 'PG-1' },
      }),
    ).rejects.toThrow();
  });
});
