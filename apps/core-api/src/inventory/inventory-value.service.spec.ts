import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import { InventoryValueService } from './inventory-value.service.js';

/** The caller works at site-a; `otherSiteActive` says whether site-b of the same company is open. */
function setup(otherSiteActive: boolean) {
  const groupBy = vi
    .fn()
    .mockResolvedValue([
      { item_id: 'item-1', _sum: { quantity: new Prisma.Decimal(5) } },
    ]);
  const prisma = {
    site: {
      findMany: vi.fn().mockImplementation(async ({ where }) =>
        where.id?.in
          ? [
              {
                id: 'site-a',
                name: 'Site A',
                legal_entity_id: 'le-1',
                legal_entity: { name: 'Entity 1' },
              },
            ]
          : [
              { id: 'site-a', is_active: true },
              { id: 'site-b', is_active: otherSiteActive },
            ],
      ),
    },
    inventoryTransaction: { groupBy },
    inventoryValuation: {
      findMany: vi.fn().mockResolvedValue([
        {
          catalog_item_id: 'item-1',
          average_unit_cost: new Prisma.Decimal(10),
          valued_quantity: new Prisma.Decimal(3),
        },
      ]),
    },
    catalogItem: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  const service = new InventoryValueService(
    prisma,
    {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    } as unknown as TenantContextService,
    {
      listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-a']),
      resolveSiteId: vi.fn().mockResolvedValue('site-a'),
    } as unknown as SiteContextService,
  );
  return { groupBy, service };
}

describe('InventoryValueService site isolation (S25)', () => {
  it.each([
    ['only the stock of their site', 'is open', true, ['site-a'], '50.00'],
    [
      'the valued pool of the company',
      'is closed',
      false,
      ['site-a', 'site-b'],
      '30.00',
    ],
  ])(
    'gives a member of one site %s when the other site %s',
    async (_result, _state, otherSiteActive, siteIds, totalValue) => {
      const { groupBy, service } = setup(otherSiteActive);

      const result = await service.report({}, new Date('2026-12-31T10:00:00Z'));

      expect(result.sites).toEqual([{ id: 'site-a', name: 'Site A' }]);
      expect(result.totalValue).toBe(totalValue);
      expect(groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            site_id: { in: siteIds },
          }),
        }),
      );
    },
  );
});
