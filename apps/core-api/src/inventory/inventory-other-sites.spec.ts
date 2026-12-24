import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AtpService } from './atp.service.js';
import { findStockAtOtherMemberSites } from './inventory-other-sites.js';

const dec = (value: number) => new Prisma.Decimal(value);

describe('findStockAtOtherMemberSites', () => {
  const siteMembership = { findMany: jest.fn() };
  const inventoryStock = { findMany: jest.fn() };
  const prisma = { siteMembership, inventoryStock } as unknown as PrismaService;
  const atp = new AtpService(
    prisma,
    {} as TenantContextService,
    {} as SiteContextService,
  );
  const scope = {
    tenantId: 'tenant-1',
    activeSiteId: 'site-vie',
    firebaseUid: 'uid-1',
    itemId: 'item-1',
  };
  const grz = { site: { id: 'site-grz', code: 'GRZ', name: 'Graz' } };

  afterEach(() => jest.clearAllMocks());

  it('sums available stock per other member site, tenant-scoped, without staging/transit', async () => {
    siteMembership.findMany.mockResolvedValue([grz]);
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
      findStockAtOtherMemberSites(prisma, atp, scope),
    ).resolves.toEqual([
      {
        site_id: 'site-grz',
        site_code: 'GRZ',
        site_name: 'Graz',
        quantity_available: 12,
      },
    ]);
    expect(siteMembership.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      is_active: true,
      site_id: { not: 'site-vie' },
      user: { firebaseUid: 'uid-1' },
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
    siteMembership.findMany.mockResolvedValue([grz]);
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
      findStockAtOtherMemberSites(prisma, atp, scope),
    ).resolves.toEqual([]);
  });

  it('returns nothing without other memberships and skips the stock query', async () => {
    siteMembership.findMany.mockResolvedValue([]);
    await expect(
      findStockAtOtherMemberSites(prisma, atp, scope),
    ).resolves.toEqual([]);
    expect(inventoryStock.findMany).not.toHaveBeenCalled();
  });

  it('returns nothing without an authenticated user id', async () => {
    await expect(
      findStockAtOtherMemberSites(prisma, atp, {
        ...scope,
        firebaseUid: undefined,
      }),
    ).resolves.toEqual([]);
    expect(siteMembership.findMany).not.toHaveBeenCalled();
  });
});
