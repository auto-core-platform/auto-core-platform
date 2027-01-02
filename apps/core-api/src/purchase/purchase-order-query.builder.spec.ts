import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  buildPurchaseOrderCursorWhere,
  purchaseOrderFilterWhere,
} from './purchase-order-list-cursor.js';
import { PurchaseOrderQueryBuilder } from './purchase-order-query.builder.js';
import type { FindPurchaseOrdersQueryDto } from './dto/find-purchase-orders-query.dto.js';

describe('PurchaseOrderQueryBuilder', () => {
  describe('usesAdvancedQuery', () => {
    it('WHEN status is OVERDUE without any paging THEN the advanced path is used (the legacy path cannot filter it)', () => {
      expect(
        PurchaseOrderQueryBuilder.usesAdvancedQuery({ status: 'OVERDUE' }),
      ).toBe(true);
      const prismaQuery = PurchaseOrderQueryBuilder.toPrismaQuery({
        status: 'OVERDUE',
      });
      expect(prismaQuery.where).toEqual({
        status: { in: ['SENT', 'PARTIAL'] },
        expected_delivery_date: { lt: expect.any(Date) },
      });
    });

    it('returns false when only open or all status is provided', () => {
      expect(
        PurchaseOrderQueryBuilder.usesAdvancedQuery({ status: 'open' }),
      ).toBe(false);
      expect(
        PurchaseOrderQueryBuilder.usesAdvancedQuery({ status: 'all' }),
      ).toBe(false);
      expect(PurchaseOrderQueryBuilder.usesAdvancedQuery({})).toBe(false);
    });

    it('returns true when pagination, search, sort, or concrete status is provided', () => {
      expect(PurchaseOrderQueryBuilder.usesAdvancedQuery({ page: 2 })).toBe(
        true,
      );
      expect(
        PurchaseOrderQueryBuilder.usesAdvancedQuery({ search: 'PO-2026' }),
      ).toBe(true);
      expect(
        PurchaseOrderQueryBuilder.usesAdvancedQuery({
          sortField: 'createdAt',
        }),
      ).toBe(true);
      expect(
        PurchaseOrderQueryBuilder.usesAdvancedQuery({ status: 'DRAFT' }),
      ).toBe(true);
    });
  });

  describe('toPrismaQuery', () => {
    it('WHEN status is OVERDUE THEN it filters open orders past their delivery day instead of a status equals', () => {
      const prismaQuery = PurchaseOrderQueryBuilder.toPrismaQuery({
        status: 'OVERDUE',
        page: 1,
      });
      expect(prismaQuery.where).toEqual({
        status: { in: ['SENT', 'PARTIAL'] },
        expected_delivery_date: { lt: expect.any(Date) },
      });
    });

    it('builds prisma query with status filter and pagination', () => {
      const query: FindPurchaseOrdersQueryDto = {
        status: 'SENT',
        search: 'vendor',
        page: 2,
        pageSize: 10,
        sortField: 'createdAt',
        sortDirection: 'desc',
      };

      const prismaQuery = PurchaseOrderQueryBuilder.toPrismaQuery(query);

      expect(prismaQuery.skip).toBe(10);
      expect(prismaQuery.take).toBe(10);
      // The search is applied on top (AUT-3296, `purchase-order-search-list.ts`).
      expect(prismaQuery.where).toEqual({ status: 'SENT' });
      expect(prismaQuery.orderBy).toEqual([{ createdAt: 'desc' }]);
    });
  });

  describe('toPrismaQuery in_transit', () => {
    it('filters sent and partially received orders', () => {
      const prismaQuery = PurchaseOrderQueryBuilder.toPrismaQuery({
        status: 'in_transit',
        page: 1,
        pageSize: 10,
      });
      expect(prismaQuery.where).toEqual({
        status: { in: ['SENT', 'PARTIAL'] },
      });
    });
  });

  describe('same matches for every sort (AUT-3295)', () => {
    const cursorWhere = (status: string, search: string) =>
      buildPurchaseOrderCursorWhere('t1', 's1', { status, search });

    it.each([
      ['open', 'OF-1007-MAH'],
      ['all', '%'],
      ['in_transit', '_'],
      ['CANCELLED', 'OF-1'],
    ])(
      'WHEN status is %s and search is %s THEN the offset pages filter like the cursor blocks',
      (status, search) => {
        for (const sortField of ['vendor.name', 'status', 'total_amount']) {
          const { where } = PurchaseOrderQueryBuilder.toPrismaQuery({
            status,
            search,
            sortField,
          });
          expect({ tenant_id: 't1', site_id: 's1', ...where }).toEqual(
            cursorWhere(status, search),
          );
        }
      },
    );

    it.each(['expected_date', 'created_at'])(
      'WHEN the sort field is %s THEN it is a 400 LIST_SORT_UNSUPPORTED',
      (sortField) => {
        let thrown: unknown;
        try {
          PurchaseOrderQueryBuilder.toPrismaQuery({ sortField });
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(BadRequestException);
        expect((thrown as BadRequestException).getResponse()).toMatchObject({
          code: 'LIST_SORT_UNSUPPORTED',
        });
      },
    );
  });

  describe('toPaginatedResponse', () => {
    it('returns paginated metadata using query defaults', () => {
      const result = PurchaseOrderQueryBuilder.toPaginatedResponse(
        { data: [{ id: 'po-1' } as never], total: 42 },
        { page: 2, pageSize: 10 },
      );

      expect(result).toEqual({
        data: [{ id: 'po-1' }],
        meta: {
          total: 42,
          page: 2,
          pageSize: 10,
          pageCount: 5,
        },
      });
    });
  });

  describe('toLegacyPaginatedResponse', () => {
    it('returns single-page metadata for legacy list responses', () => {
      const result = PurchaseOrderQueryBuilder.toLegacyPaginatedResponse({
        data: [{ id: 'po-1' } as never, { id: 'po-2' } as never],
        total: 2,
      });

      expect(result).toEqual({
        data: [{ id: 'po-1' }, { id: 'po-2' }],
        meta: {
          total: 2,
          page: 1,
          pageSize: 2,
          pageCount: 1,
        },
      });
    });
  });
});
