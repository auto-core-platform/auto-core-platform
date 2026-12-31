import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import { InventoryValueService } from './inventory-value.service.js';

describe('InventoryValueService partial-site isolation (S25)', () => {
  it('scopes stock and late count queries to authorized sites when caller omits siteId in a 2-site LE', async () => {
    const groupBy = jest.fn().mockResolvedValue([]);
    const prisma = {
      site: {
        findMany: jest.fn().mockImplementation(async ({ where }) => {
          if (where.id?.in) {
            return [
              {
                id: 'site-a',
                name: 'Site A',
                legal_entity_id: 'le-1',
                legal_entity: { name: 'Entity 1' },
              },
            ];
          }
          // All sites in le-1 include site-b which caller cannot access
          return [{ id: 'site-a' }, { id: 'site-b' }];
        }),
      },
      inventoryTransaction: {
        groupBy,
      },
      inventoryValuation: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      catalogItem: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    } as unknown as TenantContextService;
    const siteContext = {
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-a']),
      resolveSiteId: jest.fn().mockResolvedValue('site-a'),
    } as unknown as SiteContextService;

    const service = new InventoryValueService(
      prisma,
      tenantContext,
      siteContext,
    );
    const result = await service.report({}, new Date('2026-12-31T10:00:00Z'));

    expect(result.sites).toEqual([{ id: 'site-a', name: 'Site A' }]);
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: { in: ['site-a'] },
        }),
      }),
    );
  });
});
