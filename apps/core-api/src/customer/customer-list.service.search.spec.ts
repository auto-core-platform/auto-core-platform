import { CustomerListService } from './customer-list.service.js';

describe('CustomerListService cursor search', () => {
  it('uses the same search predicate as the offset list', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const tx = {
      customer: { findMany },
      externalIdMapping: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const scopeContext = {
      read: jest.fn((_header, _meta, fn) =>
        fn({
          tx,
          tenantId: 'tenant-1',
          siteId: null,
          scopeContextDigest: 'digest',
        }),
      ),
    };
    const service = new CustomerListService(scopeContext as never);

    await service.findAllWithCursor(
      { search: 'W-12345AB' },
      undefined,
    );

    const where = JSON.stringify(findMany.mock.calls[0][0].where);
    expect(where).toContain('"tenant_id":"tenant-1"');
    expect(where).toContain('"plate_normalized":{"contains":"W12345AB"}');
    expect(where).toContain('"vehicles":{"some":{"tenant_id":"tenant-1"');
  });
});
