import { PurchaseOrderStatus } from '@prisma/client';
import {
  assertNoPurchaseOrderOffsetParams,
  buildPurchaseOrderCursorWhere,
  purchaseOrderListFilterContext,
  resolvePurchaseOrderCursorLimit,
  resolvePurchaseOrderCursorSort,
} from './purchase-order-list-cursor.js';

describe('purchase order list cursor helpers', () => {
  it.each([
    [undefined, undefined, 'createdAt', 'desc'],
    ['createdAt', undefined, 'createdAt', 'asc'],
    ['createdAt', 'desc', 'createdAt', 'desc'],
    ['order_number', undefined, 'order_number', 'asc'],
  ] as const)(
    'WHEN sort is (%s, %s) THEN the cursor sort is %s %s',
    (sortField, sortDirection, field, direction) => {
      expect(
        resolvePurchaseOrderCursorSort(sortField, sortDirection),
      ).toMatchObject({ field, direction });
    },
  );

  it.each([
    'status',
    'total_amount',
    'vendor.name',
    'constructor',
    '__proto__',
  ])(
    'WHEN sort is %s THEN it is rejected with LIST_CURSOR_SORT_UNSUPPORTED',
    (sortField) => {
      expect(() => resolvePurchaseOrderCursorSort(sortField)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'LIST_CURSOR_SORT_UNSUPPORTED',
          }),
        }),
      );
    },
  );

  it('WHEN offset paging is mixed in THEN it is rejected', () => {
    expect(() => assertNoPurchaseOrderOffsetParams({ page: 2 })).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'LIST_CURSOR_PARAM_FORBIDDEN',
        }),
      }),
    );
    expect(() => assertNoPurchaseOrderOffsetParams({})).not.toThrow();
  });

  it('WHEN the limit is missing or out of range THEN it defaults to 50 and clamps to 1..100', () => {
    expect(resolvePurchaseOrderCursorLimit()).toBe(50);
    expect(resolvePurchaseOrderCursorLimit('0')).toBe(1);
    expect(resolvePurchaseOrderCursorLimit('500')).toBe(100);
  });

  it('WHEN filters are built THEN visibility is tenant and site, open excludes completed, search covers number and vendor', () => {
    expect(buildPurchaseOrderCursorWhere('t', 's', {})).toEqual({
      tenant_id: 't',
      site_id: 's',
    });
    expect(buildPurchaseOrderCursorWhere('t', 's', { status: 'all' })).toEqual({
      tenant_id: 't',
      site_id: 's',
    });
    expect(
      buildPurchaseOrderCursorWhere('t', 's', { status: 'in_transit' }).status,
    ).toEqual({
      in: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL],
    });
    expect(
      buildPurchaseOrderCursorWhere('t', 's', { status: 'open' }).status,
    ).toEqual({
      in: [
        PurchaseOrderStatus.DRAFT,
        PurchaseOrderStatus.SENT,
        PurchaseOrderStatus.PARTIAL,
      ],
    });
    expect(
      buildPurchaseOrderCursorWhere('t', 's', { status: 'SENT', search: 'x' }),
    ).toMatchObject({ status: 'SENT', OR: expect.any(Array) });
    expect(purchaseOrderListFilterContext({ search: 'x' })).toEqual({
      search: 'x',
      status: '',
    });
  });
});
