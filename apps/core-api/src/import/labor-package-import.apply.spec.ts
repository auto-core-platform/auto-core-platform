import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportEntityType, ImportRowAction, type Prisma } from '@prisma/client';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { applyLaborPackageImportRow } from './labor-package-import.apply.js';

function createTxMock() {
  return {
    laborPackage: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    laborPackageVersion: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    laborPackageItem: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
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

const versionPayload = {
  kind: 'VERSION',
  external_id: 'PV-1',
  code: 'SVC-A',
  name: 'Service A',
  make: null,
  description: null,
  is_active: null,
  version: 2,
  valid_from: '2026-07-01',
  valid_to: null,
  fixed_price_net: 149,
  fit_model: null,
  fit_year_from: null,
  fit_year_to: null,
};

describe('labor package import apply', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates the package once and a version in the tenant, with its mapping', async () => {
    const tx = createTxMock();
    tx.laborPackage.findFirst.mockResolvedValue(null);
    tx.laborPackage.create.mockResolvedValue({ id: 'pkg-1', code: 'SVC-A' });
    tx.laborPackageVersion.create.mockResolvedValue({
      id: 'ver-1',
      version: 2,
    });

    await applyLaborPackageImportRow(asTx(tx), ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'PV-1',
      normalized_json: versionPayload,
    });

    expect(tx.laborPackage.findFirst.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      code: 'SVC-A',
    });
    expect(tx.laborPackage.create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 'tenant-1',
      is_active: true,
    });
    const { data } = tx.laborPackageVersion.create.mock.calls[0][0];
    expect(data).toMatchObject({
      tenant_id: 'tenant-1',
      package_id: 'pkg-1',
      version: 2,
    });
    expect(String(data.fixed_price_net)).toBe('149');
    expect(tx.externalIdMapping.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity_type: ImportEntityType.LABOR_PACKAGE,
        external_id: 'PV-1',
        entity_id: 'ver-1',
      }),
    });
  });

  it('reuses an existing package for another version', async () => {
    const tx = createTxMock();
    tx.laborPackage.findFirst.mockResolvedValue({ id: 'pkg-1', code: 'SVC-A' });
    tx.laborPackageVersion.create.mockResolvedValue({
      id: 'ver-2',
      version: 2,
    });

    await applyLaborPackageImportRow(asTx(tx), ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'PV-1',
      normalized_json: versionPayload,
    });

    expect(tx.laborPackage.create).not.toHaveBeenCalled();
  });

  it('creates an item under its version and maps it with the item: prefix', async () => {
    const tx = createTxMock();
    tx.laborPackageItem.create.mockResolvedValue({
      id: 'item-1',
      type: 'LABOR',
      sort_order: 1,
    });

    await applyLaborPackageImportRow(asTx(tx), ctx, {
      row_no: 2,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'PI-1',
      normalized_json: {
        kind: 'ITEM',
        external_id: 'PI-1',
        version_id: 'ver-1',
        line_no: 1,
        type: 'LABOR',
        labor_operation_id: 'op-1',
        catalog_item_id: null,
        description: null,
        quantity: 1.5,
        unit_price: null,
      },
    });

    expect(tx.laborPackageItem.create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 'tenant-1',
      version_id: 'ver-1',
      labor_operation_id: 'op-1',
      sort_order: 1,
    });
    expect(tx.externalIdMapping.create.mock.calls[0][0].data.external_id).toBe(
      'item:PI-1',
    );
  });

  it('updates inside the tenant and never deletes', async () => {
    const tx = createTxMock();
    tx.laborPackageVersion.findFirst.mockResolvedValue({
      id: 'ver-1',
      package_id: 'pkg-1',
      valid_from: new Date('2026-07-01T00:00:00Z'),
      fixed_price_net: null,
      package: { name: 'Old', description: null },
    });

    await applyLaborPackageImportRow(asTx(tx), ctx, {
      row_no: 1,
      action: ImportRowAction.UPDATE,
      entity_id: 'ver-1',
      external_id: 'PV-1',
      normalized_json: versionPayload,
    });

    expect(tx.laborPackageVersion.findFirst.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      id: 'ver-1',
    });
    expect(tx.laborPackageVersion.update).toHaveBeenCalledTimes(1);
    expect(tx.laborPackage.delete).not.toHaveBeenCalled();
    expect(tx.laborPackageVersion.delete).not.toHaveBeenCalled();
    expect(tx.laborPackageItem.delete).not.toHaveBeenCalled();
  });

  it('fails a stale update whose row is gone', async () => {
    const tx = createTxMock();
    tx.laborPackageItem.findFirst.mockResolvedValue(null);
    await expect(
      applyLaborPackageImportRow(asTx(tx), ctx, {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'item-1',
        external_id: 'PI-1',
        normalized_json: { kind: 'ITEM', external_id: 'PI-1' },
      }),
    ).rejects.toThrow();
  });
});
