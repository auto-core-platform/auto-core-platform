import { BadRequestException } from '@nestjs/common';
import {
  QueryBuilder,
  type QueryParams,
} from '../common/utils/query-builder.js';
import type { Prisma } from '@prisma/client';
import type { FindPurchaseOrdersQueryDto } from './dto/find-purchase-orders-query.dto.js';
import type { PaginatedPurchaseOrderResult } from './purchase.service.js';
import { purchaseOrderFilterWhere } from './purchase-order-list-cursor.js';

/** Columns the database can order by. */
const SORT_WHITELIST = [
  'order_number',
  'status',
  'vendor.name',
  'createdAt',
  'expected_delivery_date',
] as const;

const TOTAL_SORT_FIELD = 'total_amount';

const SORT_FIELDS = new Set<string>([...SORT_WHITELIST, TOTAL_SORT_FIELD]);

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 50;

export interface PurchaseOrderPaginatedResponse {
  data: PaginatedPurchaseOrderResult['data'];
  meta: {
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
  };
}

export class PurchaseOrderQueryBuilder {
  static usesAdvancedQuery(query: FindPurchaseOrdersQueryDto): boolean {
    // The legacy (status-only) list path knows `open` and `all`; every other status, OVERDUE included, needs this one.
    const hasOtherStatus =
      !!query.status && query.status !== 'open' && query.status !== 'all';
    return hasOtherStatus || Object.keys(this.toQueryParams(query)).length > 0;
  }

  /** `total_amount` is computed from the lines: the offset list sorts it in memory (see `executeFindAllPurchaseOrdersByTotal`). */
  static sortsByTotal(query: FindPurchaseOrdersQueryDto): boolean {
    return query.sortField === TOTAL_SORT_FIELD;
  }

  static toLegacyStatus(query: FindPurchaseOrdersQueryDto): string | undefined {
    return query.status;
  }

  /** Without the search: it is applied on top of this query (`purchase-order-search-list.ts`). */
  static toPrismaQuery(
    query: FindPurchaseOrdersQueryDto,
  ): Prisma.PurchaseOrderFindManyArgs {
    if (query.sortField && !SORT_FIELDS.has(query.sortField)) {
      throw new BadRequestException({
        code: 'LIST_SORT_UNSUPPORTED',
        message: 'This list cannot be sorted by this field.',
      });
    }
    const { orderBy, skip, take } = QueryBuilder.buildPrismaQuery(
      this.toQueryParams(query),
      [...SORT_WHITELIST],
    );
    return { where: purchaseOrderFilterWhere(query), orderBy, skip, take };
  }

  static toPaginatedResponse(
    result: PaginatedPurchaseOrderResult,
    query: FindPurchaseOrdersQueryDto,
  ): PurchaseOrderPaginatedResponse {
    const queryParams = this.toQueryParams(query);
    const page = queryParams.page ?? DEFAULT_PAGE;
    const pageSize = queryParams.pageSize ?? DEFAULT_PAGE_SIZE;

    return {
      data: result.data,
      meta: {
        total: result.total,
        page,
        pageSize,
        pageCount: Math.ceil(result.total / pageSize),
      },
    };
  }

  static toLegacyPaginatedResponse(
    result: PaginatedPurchaseOrderResult,
  ): PurchaseOrderPaginatedResponse {
    const pageSize = result.data.length || 1;

    return {
      data: result.data,
      meta: {
        total: result.total,
        page: 1,
        pageSize,
        pageCount: 1,
      },
    };
  }

  private static toQueryParams(query: FindPurchaseOrdersQueryDto): QueryParams {
    const queryParams: QueryParams = {};

    if (query.search) {
      queryParams.search = query.search;
    }
    if (query.page) {
      queryParams.page = query.page;
    }
    if (query.pageSize) {
      queryParams.pageSize = query.pageSize;
    }
    if (query.sortField && query.sortField !== TOTAL_SORT_FIELD) {
      queryParams.sorting = [
        {
          field: query.sortField,
          direction: query.sortDirection ?? 'asc',
        },
      ];
    }
    return queryParams;
  }
}
