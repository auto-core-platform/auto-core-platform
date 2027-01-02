import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AtpService } from './atp.service.js';
import { findStockAtOtherCompanySites } from './inventory-other-sites.js';

const dec = (value: number) => new Prisma.Decimal(value);

describe('findStockAtOtherCompanySites', () => {
  const site = { findMany: vi.fn() };
  const inventoryStock = { findMany: vi.fn() };
  const prisma = { site, inventoryStock } as unknown as PrismaService;
  const atp = new AtpService(
    prisma,
    {} as TenantContextService,
    {} as SiteContextService,
  );
  const scope = {
    tenantId: 'tenant-1',
    activeSiteId: 'site-vie',
    itemId: 'item-1',
  };
  const grz = { id: 'site-grz', code: 'GRZ', name: 'Graz' };

  afterEach(() => vi.clearAllMocks());

  it('sums stock per other site of the same company, tenant-scoped, without staging/transit', async () => {
    site.findMany.mockResolvedValue([grz]);
    inventoryStock.findMany.mockResolvedValue([
      {
        id: 's1',
        site_id: 'site-grz',
        location_id: 'l1',
        quantity_on_hand: dec(10),
        quantity_reserved: dec(1),
      },
      {
        id: 's2',
        site_id: 'site-grz',
        location_id: 'l2',
        quantity_on_hand: dec(3),
        quantity_reserved: dec(0),
      },
    ]);

    await expect(
      findStockAtOtherCompanySites(prisma, atp, scope),
    ).resolves.toEqual([
      {
        site_id: 'site-grz',
        site_code: 'GRZ',
        site_name: 'Graz',
        quantity_available: 12,
      },
    ]);
    expect(site.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      is_active: true,
      id: { not: 'site-vie' },
      legal_entity: { sites: { some: { id: 'site-vie' } } },
    });
    const stockWhere = inventoryStock.findMany.mock.calls[0][0].where;
    expect(stockWhere).toMatchObject({
      tenant_id: 'tenant-1',
      catalog_item_id: 'item-1',
      site_id: { in: ['site-grz'] },
    });
    expect(stockWhere.location.type.notIn).toEqual([
      'staging_tote',
      'in_transit',
      'blocked',
    ]);
  });

  it('omits sites without available stock', async () => {
    site.findMany.mockResolvedValue([grz]);
    inventoryStock.findMany.mockResolvedValue([
      {
        id: 's1',
        site_id: 'site-grz',
        location_id: 'l1',
        quantity_on_hand: dec(2),
        quantity_reserved: dec(2),
      },
    ]);
    await expect(
      findStockAtOtherCompanySites(prisma, atp, scope),
    ).resolves.toEqual([]);
  });

  it('returns nothing for a company with one site and skips the stock query', async () => {
    site.findMany.mockResolvedValue([]);
    await expect(
      findStockAtOtherCompanySites(prisma, atp, scope),
    ).resolves.toEqual([]);
    expect(inventoryStock.findMany).not.toHaveBeenCalled();
  });
});
