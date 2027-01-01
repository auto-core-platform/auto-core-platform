import { describe, expect, it, jest } from '@jest/globals';
import type { SearchContext } from '../search.types.js';
import { parseSearchQuery } from '../search-query.parser.js';
import { SalesOrderSearchProvider } from './sales-order-search.provider.js';

describe('global search for sales orders (AUT-4910)', () => {
  it("finds an order by the customer's order number", async () => {
    const findMany = jest.fn<(args: object) => Promise<object[]>>();
    findMany.mockResolvedValue([]);
    const provider = new SalesOrderSearchProvider({
      salesOrder: { findMany },
    } as never);

    await provider.search({
      tenantId: 'tenant-1',
      query: parseSearchQuery('PO-4910'),
      limit: 5,
      getSiteScope: async () => ({
        activeSiteId: 'site-1',
        siteIds: ['site-1'],
      }),
    } as unknown as SearchContext);

    expect(JSON.stringify(findMany.mock.calls)).toMatch(
      /"payer_order_number":\{[^}]*PO-4910/i,
    );
  });
});
