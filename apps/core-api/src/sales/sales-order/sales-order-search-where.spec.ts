import { jest } from '@jest/globals';
import {
  findSalesOrderIdsByCompactNumber,
  salesOrderSearchConditions,
  withSalesOrderSearch,
} from './sales-order-search-where.js';

const scope = { tenantId: 'tenant-1', siteId: 'site-1' };

function prismaWith(rows: { id: string; order_number: string }[]) {
  const findMany = jest.fn(async (_args: unknown) => rows);
  return { findMany, prisma: { salesOrder: { findMany } } as never };
}

describe('sales order list search (AUT-3365)', () => {
  it.each(['%', '_'])(
    'WHEN the search is %s THEN every condition matches it as a normal character',
    (search) => {
      const where = JSON.stringify(
        salesOrderSearchConditions('tenant-1', search),
      );
      expect(where).toContain(JSON.stringify(`\\${search}`));
      expect(where).not.toContain(JSON.stringify(search));
    },
  );

  it('WHEN a full name is searched THEN every word must hit a name of a customer of the tenant', () => {
    expect(
      salesOrderSearchConditions('tenant-1', 'Johanna Huber'),
    ).toContainEqual({
      customer: {
        tenant_id: 'tenant-1',
        AND: [expect.anything(), expect.anything()],
      },
    });
  });

  it('WHEN a part number without separators is searched THEN the lines of the tenant are searched', () => {
    const where = JSON.stringify(
      salesOrderSearchConditions('tenant-1', 'BF 1234'),
    );
    expect(where).toContain('"sku_search":{"contains":"BF1234"');
    expect(where).toContain('"items":{"some":{"tenant_id":"tenant-1"');
  });

  it('WHEN two characters are searched THEN the order lines are left out', () => {
    expect(
      JSON.stringify(salesOrderSearchConditions('tenant-1', 'ab')),
    ).not.toContain('"items"');
  });

  it('WHEN a number is typed without separators THEN only real matches of the tenant and site count', async () => {
    const { prisma, findMany } = prismaWith([
      { id: 'hit', order_number: 'SO-2026-0001' },
      { id: 'near', order_number: 'SO-2026-1001' },
    ]);

    await expect(
      findSalesOrderIdsByCompactNumber(
        prisma,
        { tenantId: 'tenant-1', siteIds: ['site-1'] },
        'so 2026 0001',
      ),
    ).resolves.toEqual(['hit']);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: { in: ['site-1'] },
        }),
      }),
    );
  });

  it('WHEN the offset list is searched THEN the search is added to its filters', async () => {
    const { prisma } = prismaWith([]);
    const args = { where: { status: 'DRAFT' as const }, take: 10 };

    await expect(
      withSalesOrderSearch(prisma, scope, args, 'Huber'),
    ).resolves.toEqual({
      take: 10,
      where: { AND: [{ status: 'DRAFT' }, { OR: expect.any(Array) }] },
    });
    await expect(
      withSalesOrderSearch(prisma, scope, args, undefined),
    ).resolves.toBe(args);
  });
});
