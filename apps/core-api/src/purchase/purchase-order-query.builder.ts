import {
  QueryBuilder,
  type FilterParam,
  type QueryParams,
} from '../common/utils/query-builder.js';
import type { Prisma } from '@prisma/client';
import type { FindPurchaseOrdersQueryDto } from './dto/find-purchase-orders-query.dto.js';
import type { PaginatedPurchaseOrderResult } from './purchase.service.js';
import {
  PURCHASE_ORDER_OVERDUE_FILTER,
  purchaseOrderOverdueWhere,
} from './purchase-order-list-cursor.js';

const SORT_WHITELIST = [
  'order_number',
  'status',
  'vendor.name',
  'createdAt',
  'created_at',
  'expected_date',
  'expected_delivery_date',
] as const;

const TOTAL_SORT_FIELD = 'total_amount';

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
    // OVERDUE is a derived filter the legacy (status-only) list path cannot express.
    return (
      query.status === PURCHASE_ORDER_OVERDUE_FILTER ||
      Object.keys(this.toQueryParams(query)).length > 0
    );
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
    const queryParams = this.toQueryParams(query);
    const prismaQuery = QueryBuilder.buildPrismaQuery(queryParams, [
      ...SORT_WHITELIST,
    ]);
    if (query.status !== PURCHASE_ORDER_OVERDUE_FILTER) return prismaQuery;
    return {
      ...prismaQuery,
      where: { AND: [prismaQuery.where ?? {}, purchaseOrderOverdueWhere()] },
    };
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
    const statusFilter = this.toStatusFilter(query.status);
    if (statusFilter) {
      queryParams.filters = [statusFilter];
    }

    return queryParams;
  }

  /** `open`, `all` and the derived `OVERDUE` are not a plain status equals; `in_transit` is sent or partial. */
  private static toStatusFilter(status?: string): FilterParam | undefined {
    if (status === 'in_transit') {
      return { field: 'status', operator: 'in', value: ['SENT', 'PARTIAL'] };
    }
    const isConcrete =
      status &&
      status !== 'open' &&
      status !== 'all' &&
      status !== PURCHASE_ORDER_OVERDUE_FILTER;
    return isConcrete
      ? { field: 'status', operator: 'equals', value: status }
      : undefined;
  }
}
