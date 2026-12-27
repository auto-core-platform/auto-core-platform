import { describe, expect, it, jest } from '@jest/globals';
import { ReplenishmentService } from './replenishment.service.js';

describe('ReplenishmentService.findProposals (AUT-3142)', () => {
  it('asks only for articles that may still be ordered, of one tenant and site', async () => {
    const findMany = jest.fn<(args: object) => Promise<never[]>>();
    findMany.mockResolvedValue([]);
    const service = new ReplenishmentService(
      { catalogItemStockLevel: { findMany } } as never,
      {} as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
      { getSiteId: () => Promise.resolve('s1') } as never,
    );

    expect(await service.findProposals()).toEqual([]);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't1',
          site_id: 's1',
          catalog_item: {
            tenant_id: 't1',
            superseded_by_id: null,
            deactivated_at: null,
          },
        },
      }),
    );
  });
});
