import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AtpService } from './atp.service.js';
import { findStockAtSite } from './inventory-site-stock.js';

const dec = (value: number) => new Prisma.Decimal(value);

describe('findStockAtSite', () => {
  const site = { findFirst: vi.fn() };
  const inventoryStock = { findMany: vi.fn() };
  const prisma = { site, inventoryStock } as unknown as PrismaService;
  const atp = new AtpService(
    prisma,
    {} as TenantContextService,
    {} as SiteContextService,
  );
  const scope = {
    tenantId: 'tenant-1',
    siteId: 'site-vie',
    itemIds: ['item-1', 'item-2'],
  };

  afterEach(() => vi.clearAllMocks());

  it('returns available stock per item, 0 for items without stock, tenant- and site-scoped', async () => {
    site.findFirst.mockResolvedValue({ id: 'site-vie' });
    inventoryStock.findMany.mockResolvedValue([
      {
        id: 's1',
        catalog_item_id: 'item-1',
        location_id: 'l1',
        quantity_on_hand: dec(5),
        quantity_reserved: dec(1),
      },
      {
        id: 's2',
        catalog_item_id: 'item-1',
        location_id: 'l2',
        quantity_on_hand: dec(2),
        quantity_reserved: dec(0),
      },
    ]);

    await expect(findStockAtSite(prisma, atp, scope)).resolves.toEqual([
      { catalog_item_id: 'item-1', quantity_available: 6 },
      { catalog_item_id: 'item-2', quantity_available: 0 },
    ]);
    expect(site.findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'site-vie',
      tenant_id: 'tenant-1',
      is_active: true,
    });
    const where = inventoryStock.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-vie',
      catalog_item_id: { in: ['item-1', 'item-2'] },
    });
    expect(where.location.type.notIn).toEqual(['staging_tote', 'in_transit', 'blocked']);
  });

  it('rejects a site that is not an active site of the tenant', async () => {
    site.findFirst.mockResolvedValue(null);
    await expect(findStockAtSite(prisma, atp, scope)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(inventoryStock.findMany).not.toHaveBeenCalled();
  });

  it('skips the stock query without items', async () => {
    site.findFirst.mockResolvedValue({ id: 'site-vie' });
    await expect(
      findStockAtSite(prisma, atp, { ...scope, itemIds: [] }),
    ).resolves.toEqual([]);
    expect(inventoryStock.findMany).not.toHaveBeenCalled();
  });
});
