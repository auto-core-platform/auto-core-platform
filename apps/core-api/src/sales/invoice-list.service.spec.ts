import { InvoiceListService } from './invoice-list.service.js';

describe('InvoiceListService site scope (AUT-2547)', () => {
  const findMany = jest.fn().mockResolvedValue([]);
  const tx = { invoice: { findMany } };
  const scopeContext = {
    read: jest.fn(
      async (
        _header: string | undefined,
        _operation: unknown,
        reader: (snapshot: unknown) => unknown,
      ) =>
        reader({
          tx,
          tenantId: 'tenant-1',
          siteId: 'site-a',
          scopeContextDigest: 'digest',
        }),
    ),
  };
  const siteContext = {
    listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-a']),
  };
  const service = new InvoiceListService(
    scopeContext as never,
    siteContext as never,
  );

  beforeEach(() => findMany.mockClear());

  it('limits the capped count to authorized sites', async () => {
    await service.cappedListCount({}, undefined);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ tenant_id: 'tenant-1' }, { site_id: { in: ['site-a'] } }],
        },
      }),
    );
  });

  it('limits the cursor list to authorized sites', async () => {
    await service.findAllWithCursor({}, undefined);

    const where = JSON.stringify(findMany.mock.calls[0][0].where);
    expect(where).toContain('"site_id":{"in":["site-a"]}');
  });

  it('returns nothing for a caller without authorized sites', async () => {
    siteContext.listAuthorizedSiteIds.mockResolvedValueOnce([]);

    await service.cappedListCount({}, undefined);

    expect(findMany.mock.calls[0][0].where.AND[1]).toEqual({
      site_id: { in: [] },
    });
  });
});
