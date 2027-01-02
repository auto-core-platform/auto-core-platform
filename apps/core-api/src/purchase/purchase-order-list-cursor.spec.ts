import { describe, expect, it } from 'vitest';
import { PurchaseOrderStatus } from '@prisma/client';
import {
  assertNoPurchaseOrderOffsetParams,
  buildPurchaseOrderCursorWhere,
  purchaseOrderOverdueWhere,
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

  it('WHEN the limit is missing or out of range THEN it defaults to 50 and rejects invalid values and caps at 100', () => {
    expect(resolvePurchaseOrderCursorLimit()).toBe(50);
    expect(() => resolvePurchaseOrderCursorLimit('0')).toThrow();
    expect(resolvePurchaseOrderCursorLimit('500')).toBe(100);
  });

  it('WHEN filters are built THEN visibility is tenant and site, open excludes completed, the search is no column filter', () => {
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
    ).toEqual({ tenant_id: 't', site_id: 's', status: 'SENT' });
    expect(purchaseOrderListFilterContext({ search: 'x' })).toEqual({
      search: 'x',
      status: '',
    });
  });

  it.each([
    ['winter, first of the month', '2026-01-31T23:30:00.000Z', '2026-02-01'],
    ['summer, first of the month', '2026-06-30T22:30:00.000Z', '2026-07-01'],
  ])(
    'uses the local day for the overdue cut-off at 00:30 in %s',
    (_name, at, day) => {
      expect(purchaseOrderOverdueWhere(new Date(at))).toMatchObject({
        expected_delivery_date: { lt: new Date(`${day}T00:00:00.000Z`) },
      });
    },
  );

  it('WHEN the overdue filter is applied THEN only sent or partial orders with a delivery day before today match', () => {
    const where = purchaseOrderOverdueWhere(new Date('2026-12-09T22:30:00Z'));
    expect(where).toEqual({
      status: { in: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL] },
      expected_delivery_date: { lt: new Date('2026-12-09T00:00:00.000Z') },
    });
    expect(
      buildPurchaseOrderCursorWhere('t', 's', { status: 'OVERDUE' }),
    ).toMatchObject({
      tenant_id: 't',
      site_id: 's',
      status: { in: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL] },
      expected_delivery_date: { lt: expect.any(Date) },
    });
  });
});

describe('buildPurchaseOrderCursorWhere (AUT-2575)', () => {
  it('WHEN the status filter is CANCELLED THEN only cancelled orders match, open excludes them', () => {
    expect(
      buildPurchaseOrderCursorWhere('t', 's', { status: 'CANCELLED' }).status,
    ).toBe(PurchaseOrderStatus.CANCELLED);
    expect(
      buildPurchaseOrderCursorWhere('t', 's', { status: 'open' }).status,
    ).toEqual({
      in: [
        PurchaseOrderStatus.DRAFT,
        PurchaseOrderStatus.SENT,
        PurchaseOrderStatus.PARTIAL,
      ],
    });
  });
});
