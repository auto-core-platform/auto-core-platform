import { describe, expect, it, vi } from 'vitest';
import { CustomerListService } from './customer-list.service.js';

describe('CustomerListService cursor search', () => {
  it('uses the same search predicate as the offset list', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const tx = {
      customer: { findMany },
      externalIdMapping: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const scopeContext = {
      read: vi.fn((_header, _meta, fn) =>
        fn({
          tx,
          tenantId: 'tenant-1',
          siteId: null,
          scopeContextDigest: 'digest',
        }),
      ),
    };
    const service = new CustomerListService(
      scopeContext as never,
      { getAuthenticatedUser: () => ({ role: 'SALES' }) } as never,
    );

    await service.findAllWithCursor({ search: 'W-12345AB' }, undefined);

    const where = JSON.stringify(findMany.mock.calls[0][0].where);
    expect(where).toContain('"tenant_id":"tenant-1"');
    expect(where).toContain('"plate_normalized":{"contains":"W12345AB"}');
    expect(where).toContain('"vehicles":{"some":{"tenant_id":"tenant-1"');
  });

  it.each([
    ['SALES', true],
    ['ACCOUNTING', false],
  ])(
    'WHEN %s searches THEN list and count match custom fields: %s',
    async (role, searched) => {
      const findMany = vi.fn().mockResolvedValue([]);
      const tx = {
        customer: { findMany },
        externalIdMapping: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const scopeContext = {
        read: vi.fn((_header, _meta, fn) =>
          fn({
            tx,
            tenantId: 'tenant-1',
            siteId: null,
            scopeContextDigest: 'digest',
          }),
        ),
      };
      const customFields = {
        loadVisibilityDefs: vi.fn().mockResolvedValue([
          {
            key: 'flotte',
            type: 'TEXT',
            options: null,
            archived: false,
            searchable: true,
          },
        ]),
        projectVisibleCustomFieldsWithDefs: vi.fn(),
      };
      const service = new CustomerListService(
        scopeContext as never,
        { getAuthenticatedUser: () => ({ role }) } as never,
        customFields as never,
      );

      await service.findAllWithCursor({ search: 'Fuhrpark' }, undefined);
      await service.cappedListCount({ search: 'Fuhrpark' }, undefined);

      // One query for the rows, one for the capped count.
      expect(
        findMany.mock.calls.map((call) =>
          JSON.stringify(call).includes('"path":["flotte"]'),
        ),
      ).toEqual([searched, searched]);
    },
  );
});
