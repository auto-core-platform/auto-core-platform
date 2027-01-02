import { describe, expect, it, vi } from 'vitest';
import { AuditLogAction, ImportRowAction, Prisma } from '@prisma/client';
import { ApplyRowStaleError } from './import-apply.errors.js';
import { applyPartSiteSettingRow } from './part-site-setting-import.apply.js';

const UPDATED_AT = new Date('2026-12-01T08:00:00.000Z');

const payload = {
  external_id: 'MU-100|MAIN',
  part_id: 'part-1',
  site_id: 'site-1',
  part_number: 'MU-100',
  site_code: 'MAIN',
  min_stock: 4,
  refill_to: 10,
  existing_min_stock: null,
  existing_refill_to: null,
};

function setup(
  current: { min: number; refill: number | null } | null = null,
  part: Record<string, unknown> | null = {},
) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    catalogItem: {
      findFirst: vi.fn().mockResolvedValue(
        part && {
          unit: 'pcs',
          deactivated_at: null,
          updatedAt: UPDATED_AT,
          ...part,
        },
      ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    site: { findFirst: vi.fn().mockResolvedValue({ id: 'site-1' }) },
    catalogItemStockLevel: {
      findFirst: vi.fn().mockResolvedValue(
        current && {
          min_quantity: new Prisma.Decimal(current.min),
          refill_to:
            current.refill === null ? null : new Prisma.Decimal(current.refill),
        },
      ),
      upsert: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    externalIdMapping: { create: vi.fn(), upsert: vi.fn() },
  };
  const audit = { writeEntityAudit: vi.fn().mockResolvedValue(undefined) };
  const apply = (
    overrides: Partial<
      Record<keyof typeof payload, string | number | null>
    > = {},
  ) =>
    applyPartSiteSettingRow(
      tx as never,
      {
        tenantId: 'tenant-1',
        job: { id: 'job-1', source_system: 'legacy', options_json: {} },
        actorUserId: 'user-1',
        audit: audit as never,
      },
      {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: 'part-1',
        external_id: 'MU-100|MAIN',
        normalized_json: { ...payload, ...overrides },
      },
    );
  const expectNothingWritten = () => {
    expect(tx.catalogItemStockLevel.upsert).not.toHaveBeenCalled();
    expect(tx.catalogItemStockLevel.deleteMany).not.toHaveBeenCalled();
    expect(tx.catalogItem.updateMany).not.toHaveBeenCalled();
    expect(audit.writeEntityAudit).not.toHaveBeenCalled();
  };
  return { tx, audit, apply, expectNothingWritten };
}

describe('applyPartSiteSettingRow (AUT-4903)', () => {
  it('writes the limits with an audit row and no external id mapping', async () => {
    const { tx, audit, apply } = setup();
    await apply();
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.catalogItem.findFirst.mock.invocationCallOrder[0],
    );
    expect(tx.catalogItemStockLevel.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          catalog_item_id: 'part-1',
          min_quantity: 4,
          refill_to: 10,
        },
      }),
    );
    expect(tx.catalogItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'part-1', tenant_id: 'tenant-1' },
      data: { updatedAt: UPDATED_AT },
    });
    expect(audit.writeEntityAudit).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      'user-1',
      'job-1',
      'CatalogItem',
      'part-1',
      AuditLogAction.UPDATE,
      { site_id: 'site-1', min_stock: null, refill_to: null },
      { site_id: 'site-1', min_stock: 4, refill_to: 10 },
    );
    expect(tx.externalIdMapping.create).not.toHaveBeenCalled();
    expect(tx.externalIdMapping.upsert).not.toHaveBeenCalled();
  });

  it('removes the limits', async () => {
    const { tx, apply } = setup({ min: 4, refill: 10 });
    await apply({
      min_stock: null,
      refill_to: null,
      existing_min_stock: 4,
      existing_refill_to: 10,
    });
    expect(tx.catalogItemStockLevel.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.catalogItemStockLevel.upsert).not.toHaveBeenCalled();
  });

  it('writes nothing when the limits are already the planned ones', async () => {
    const { apply, expectNothingWritten } = setup({ min: 4, refill: 10 });
    await apply();
    expectNothingWritten();
  });

  it('turns limits changed since the preview into a stale row', async () => {
    const { apply, expectNothingWritten } = setup({ min: 2, refill: null });
    await expect(apply()).rejects.toBeInstanceOf(ApplyRowStaleError);
    expectNothingWritten();
  });

  it('turns a missing part or an inactive site into a stale row', async () => {
    const withoutPart = setup(null, null);
    await expect(withoutPart.apply()).rejects.toBeInstanceOf(
      ApplyRowStaleError,
    );
    const withoutSite = setup();
    withoutSite.tx.site.findFirst.mockResolvedValue(null);
    await expect(withoutSite.apply()).rejects.toBeInstanceOf(
      ApplyRowStaleError,
    );
    withoutPart.expectNothingWritten();
    withoutSite.expectNothingWritten();
  });

  it('refuses a part deactivated since the preview', async () => {
    const { apply, expectNothingWritten } = setup(null, {
      deactivated_at: new Date('2027-01-01T00:00:00.000Z'),
    });
    await expect(apply()).rejects.toMatchObject({
      response: { code: 'CATALOG_ITEM_INACTIVE' },
    });
    expectNothingWritten();
  });
});
