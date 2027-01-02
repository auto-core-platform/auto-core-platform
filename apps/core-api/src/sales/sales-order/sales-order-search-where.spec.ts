import { describe, expect, it } from 'vitest';
import {
  salesOrderSearchConditions,
  withSalesOrderSearch,
} from './sales-order-search-where.js';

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

  it.each(['SO20260001', 'so 2026 0001'])(
    'WHEN "%s" is searched THEN the number without separators is compared in the database',
    (search) => {
      expect(salesOrderSearchConditions('tenant-1', search)).toContainEqual({
        order_number_search: { contains: 'so20260001', mode: 'insensitive' },
      });
    },
  );

  it('WHEN a broad number such as so2026 is searched THEN no list of order ids is bound', () => {
    const conditions = salesOrderSearchConditions('tenant-1', 'so2026');

    expect(conditions).toContainEqual({
      order_number_search: { contains: 'so2026', mode: 'insensitive' },
    });
    expect(conditions.filter((condition) => condition.id)).toEqual([]);
  });

  it("WHEN the customer's order number is searched THEN the list finds it (AUT-4910)", () => {
    expect(salesOrderSearchConditions('tenant-1', ' PO-4910 ')).toContainEqual({
      payer_order_number: { contains: 'PO-4910', mode: 'insensitive' },
    });
  });

  it('WHEN the offset list is searched THEN the search is added to its filters', () => {
    const args = { where: { status: 'DRAFT' as const }, take: 10 };

    expect(withSalesOrderSearch('tenant-1', args, 'Huber')).toEqual({
      take: 10,
      where: { AND: [{ status: 'DRAFT' }, { OR: expect.any(Array) }] },
    });
    expect(withSalesOrderSearch('tenant-1', args, undefined)).toBe(args);
  });
});
