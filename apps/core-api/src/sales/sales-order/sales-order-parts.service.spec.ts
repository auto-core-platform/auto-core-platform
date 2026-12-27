import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { getExplicitSiteId } from '../../common/services/explicit-site.storage.js';
import { SalesOrderPartsService } from './sales-order-parts.service.js';

function setup(order: { site_id: string } | null) {
  const findFirst = jest
    .fn<(args: object) => Promise<{ site_id: string } | null>>()
    .mockResolvedValue(order);
  const searchedAt: Array<string | undefined> = [];
  const findAll = jest.fn<(params: object) => Promise<object>>(() => {
    searchedAt.push(getExplicitSiteId());
    return Promise.resolve({ data: [] });
  });
  const service = new SalesOrderPartsService(
    { salesOrder: { findFirst } } as never,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    {
      listAuthorizedSiteIds: () => Promise.resolve(['site-a', 'site-b']),
    } as never,
    { findAll } as never,
  );
  return { service, findFirst, findAll, searchedAt };
}

describe('SalesOrderPartsService (AUT-3362)', () => {
  it("searches the parts at the order's site", async () => {
    const { service, findFirst, findAll, searchedAt } = setup({
      site_id: 'site-b',
    });

    await service.search('order-1', 'OIL');

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'order-1',
        tenant_id: 'tenant-1',
        site_id: { in: ['site-a', 'site-b'] },
      },
      select: { site_id: true },
    });
    expect(findAll).toHaveBeenCalledWith({
      search: 'OIL',
      pageSize: 10,
      withSuccessors: true,
    });
    expect(searchedAt).toEqual(['site-b']);
    expect(getExplicitSiteId()).toBeUndefined();
  });

  it('answers 404 and searches nothing for an order of another tenant or an unauthorized site', async () => {
    const { service, findAll } = setup(null);

    await expect(service.search('order-1')).rejects.toThrow(NotFoundException);
    expect(findAll).not.toHaveBeenCalled();
  });
});
