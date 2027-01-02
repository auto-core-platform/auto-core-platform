import { describe, expect, it, vi } from 'vitest';
import { VendorListService } from './vendor-list.service.js';

describe('VendorListService linked records (AUT-1836)', () => {
  it('counts links tenant-wide and exposes one total instead of the raw _count', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'v-1',
        name: 'Hella',
        _count: {
          purchase_orders: 1,
          purchase_invoices: 2,
          vehicle_purchases: 0,
          vehicle_orders: 0,
          vendorArticles: 3,
          vendorCreditNotes: 0,
        },
      },
      {
        id: 'v-2',
        name: 'Frei',
        _count: {
          purchase_orders: 0,
          purchase_invoices: 0,
          vehicle_purchases: 0,
          vehicle_orders: 0,
          vendorArticles: 0,
          vendorCreditNotes: 0,
        },
      },
    ]);
    const scopeContext = {
      read: vi.fn((_header, _meta, fn) =>
        fn({
          tx: { vendor: { findMany } },
          tenantId: 'tenant-1',
          siteId: null,
          scopeContextDigest: 'digest',
        }),
      ),
    };
    const service = new VendorListService(
      scopeContext as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const page = await service.findAllWithCursor({}, undefined);

    expect(page.data.map((v) => v.linked_records_count)).toEqual([6, 0]);
    expect(page.data[0]).not.toHaveProperty('_count');
    expect(JSON.stringify(findMany.mock.calls[0][0].where)).toContain(
      '"tenant_id":"tenant-1"',
    );
  });
});
