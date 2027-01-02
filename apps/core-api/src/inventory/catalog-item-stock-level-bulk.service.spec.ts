import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import { getExplicitSiteId } from '../common/services/explicit-site.storage.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CatalogItemStockLevelBulkService } from './catalog-item-stock-level-bulk.service.js';

const UPDATED_AT = new Date('2026-12-30T08:00:00Z');

const part = (id: string, fields: object = {}) => ({
  id,
  sku: `SKU-${id}`,
  unit: 'pcs',
  deactivated_at: null,
  updatedAt: UPDATED_AT,
  ...fields,
});

const level = (id: string, min: number, refill: number | null) => ({
  catalog_item_id: id,
  min_quantity: new Prisma.Decimal(min),
  refill_to: refill === null ? null : new Prisma.Decimal(refill),
});

function setup(parts: object[], levels: object[], role = 'ADMIN') {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    catalogItem: {
      findMany: vi.fn().mockResolvedValue(parts),
      updateMany: vi.fn(),
    },
    catalogItemStockLevel: {
      findMany: vi.fn().mockResolvedValue(levels),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  const $transaction = vi.fn((run: (tx: typeof db) => unknown) => run(db));
  const recordTenantMutation = vi.fn();
  const service = new CatalogItemStockLevelBulkService(
    { ...db, $transaction } as unknown as PrismaService,
    {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: () => ({ role }),
    } as unknown as TenantContextService,
    {
      getSiteId: () => Promise.resolve(getExplicitSiteId()),
    } as unknown as SiteContextService,
    { recordTenantMutation } as unknown as AuditService,
  );
  return { service, db, $transaction, recordTenantMutation };
}

describe('CatalogItemStockLevelBulkService (AUT-4903)', () => {
  const mixedParts = [
    part('new'),
    part('other'),
    part('same'),
    part('high'),
    part('inactive', { deactivated_at: new Date('2026-12-01') }),
  ];
  const mixedLevels = [
    level('other', 2, 20),
    level('same', 4, null),
    level('high', 1, 3),
  ];
  const mixed = {
    siteId: 'site-1',
    itemIds: ['new', 'unknown', 'other', 'same', 'high', 'inactive'],
    min_stock: 4,
  };
  const counts = {
    created: 1,
    changed: 1,
    removed: 0,
    unchanged: 1,
    failed: [
      { itemId: 'unknown', sku: null, code: 'CATALOG_ITEM_NOT_FOUND' },
      {
        itemId: 'high',
        sku: 'SKU-high',
        code: 'INVENTORY_STOCK_LEVEL_INVALID',
      },
      {
        itemId: 'inactive',
        sku: 'SKU-inactive',
        code: 'CATALOG_ITEM_INACTIVE',
      },
    ],
  };

  it('WHEN some parts are refused THEN the others are written, unchanged parts are not', async () => {
    const { service, db, recordTenantMutation } = setup(
      mixedParts,
      mixedLevels,
    );

    await expect(service.bulkUpdate(mixed)).resolves.toEqual({
      applied: true,
      ...counts,
    });

    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.catalogItem.findMany.mock.invocationCallOrder[0],
    );
    expect(db.catalogItemStockLevel.upsert).toHaveBeenCalledTimes(2);
    expect(db.catalogItem.updateMany.mock.calls).toEqual(
      ['new', 'other'].map((id) => [
        {
          where: { id, tenant_id: 'tenant-1' },
          data: { updatedAt: UPDATED_AT },
        },
      ]),
    );
    expect(recordTenantMutation).toHaveBeenCalledTimes(2);
    expect(recordTenantMutation).toHaveBeenCalledWith(
      {
        entityType: 'CATALOG_ITEM',
        entityId: 'other',
        action: 'UPDATE',
        source: 'inventory.stock_level_bulk',
        before: { site_id: 'site-1', min_stock: 2, refill_to: 20 },
        after: { site_id: 'site-1', min_stock: 4, refill_to: 20 },
      },
      db,
    );
  });

  it('WHEN it is a dry run THEN the same counts come back and nothing is locked or written', async () => {
    const { service, db, $transaction, recordTenantMutation } = setup(
      mixedParts,
      mixedLevels,
    );

    await expect(
      service.bulkUpdate({ ...mixed, dryRun: true }),
    ).resolves.toEqual({ applied: false, ...counts });

    expect($transaction).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.catalogItemStockLevel.upsert).not.toHaveBeenCalled();
    expect(recordTenantMutation).not.toHaveBeenCalled();
  });

  it('WHEN the minimum is null THEN the stored pair is removed', async () => {
    const { service, db } = setup([part('a'), part('b')], [level('a', 4, 10)]);

    await expect(
      service.bulkUpdate({
        siteId: 'site-1',
        itemIds: ['a', 'b'],
        min_stock: null,
      }),
    ).resolves.toMatchObject({ removed: 1, unchanged: 1, failed: [] });
    expect(db.catalogItemStockLevel.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('WHEN an unexpected error happens THEN it is not reported as a refused part', async () => {
    const { service, db } = setup([part('a')], []);
    const error = new Error('offline');
    db.catalogItemStockLevel.upsert.mockRejectedValue(error);

    await expect(
      service.bulkUpdate({ siteId: 'site-1', itemIds: ['a'], min_stock: 1 }),
    ).rejects.toBe(error);
  });

  it('WHEN the user may not change parts THEN nothing is read', async () => {
    const { service, db } = setup([part('a')], [], 'SALES');

    await expect(
      service.bulkUpdate({ siteId: 'site-1', itemIds: ['a'], min_stock: 1 }),
    ).rejects.toMatchObject({ status: 403 });
    expect(db.catalogItem.findMany).not.toHaveBeenCalled();
  });
});
