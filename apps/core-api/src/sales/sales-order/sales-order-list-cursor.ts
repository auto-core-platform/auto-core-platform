import { BadRequestException } from '@nestjs/common';
import { SalesOrderStatus, type Prisma } from '@prisma/client';
import {
  resolveListLimit,
  LIST_CURSOR_ENDPOINT,
  LIST_PARAMS_UNSUPPORTED_CODE,
  LIST_STATUS_INVALID_CODE,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../../common/list-cursor/index.js';
import { siteDayDate } from '../../common/i18n/vienna-date-time.js';

export const SALES_ORDER_CURSOR_ENDPOINT = LIST_CURSOR_ENDPOINT.salesOrders;

export type SalesOrderCursorSortField = 'createdAt' | 'order_number';

const SALES_ORDER_CURSOR_SORTS: Record<
  SalesOrderCursorSortField,
  CursorSortConfig
> = {
  createdAt: {
    prismaField: 'createdAt',
    valueKind: 'date',
    nullable: false,
  },
  order_number: {
    prismaField: 'order_number',
    valueKind: 'string',
    nullable: false,
  },
};

/** AUT-3370: a filter value only; an expired quote is a QUOTE whose validity has passed. */
export const QUOTE_EXPIRED_FILTER = 'QUOTE_EXPIRED';

export type SalesOrderStatusFilter =
  SalesOrderStatus | typeof QUOTE_EXPIRED_FILTER;

const SALES_ORDER_STATUS_FILTERS: SalesOrderStatusFilter[] = [
  ...Object.values(SalesOrderStatus),
  QUOTE_EXPIRED_FILTER,
];

const VALID_SALES_ORDER_STATUSES = new Set<string>(SALES_ORDER_STATUS_FILTERS);

const ALLOWED_PARAMS_KEYS = new Set([
  'filters',
  'sorting',
  'search',
  'page',
  'pageSize',
]);

export type SalesOrderCursorQuery = {
  status?: string;
  params?: string;
  page?: string;
  pageSize?: string;
  search?: string;
  sortField?: string;
  sortDirection?: string;
  limit?: string;
  cursor?: string;
};

export type ResolvedSalesOrderCursorRequest = {
  /** One or more statuses (`status=DRAFT,CONFIRMED`); undefined means every status. */
  statuses?: SalesOrderStatusFilter[];
  search?: string;
  sort: {
    field: SalesOrderCursorSortField;
    direction: KeysetSortDirection;
    config: CursorSortConfig;
  };
  limit: number;
  cursor?: string;
};

function listParamsUnsupportedException(): BadRequestException {
  return new BadRequestException({
    code: LIST_PARAMS_UNSUPPORTED_CODE,
    message:
      'These filter or sort parameters are not supported in cursor pagination mode.',
  });
}

function listStatusInvalidException(): BadRequestException {
  return new BadRequestException({
    code: LIST_STATUS_INVALID_CODE,
    message: 'The status filter value is not a valid sales order status.',
  });
}

/** Parses a comma separated status list; unknown values are rejected, never ignored. */
export function parseSalesOrderStatuses(
  raw: string | undefined,
): SalesOrderStatusFilter[] | undefined {
  if (raw === undefined) return undefined;
  const values = raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (
    values.length === 0 ||
    values.some((value) => !VALID_SALES_ORDER_STATUSES.has(value))
  ) {
    throw listStatusInvalidException();
  }
  return SALES_ORDER_STATUS_FILTERS.filter((status) => values.includes(status));
}

/** "Quote" means a still valid one; expired quotes are only found by their own filter. */
export function salesOrderStatusWhere(
  statuses: SalesOrderStatusFilter[],
  now: Date = new Date(),
): Prisma.SalesOrderWhereInput {
  const plain = statuses.filter(
    (status): status is SalesOrderStatus =>
      status !== SalesOrderStatus.QUOTE && status !== QUOTE_EXPIRED_FILTER,
  );
  const today = siteDayDate(now);
  const parts: Prisma.SalesOrderWhereInput[] = [];
  if (plain.length > 0) {
    parts.push({ status: plain.length === 1 ? plain[0] : { in: plain } });
  }
  if (statuses.includes(SalesOrderStatus.QUOTE)) {
    parts.push({
      status: SalesOrderStatus.QUOTE,
      quote_valid_until: { gte: today },
    });
  }
  if (statuses.includes(QUOTE_EXPIRED_FILTER)) {
    parts.push({
      status: SalesOrderStatus.QUOTE,
      quote_valid_until: { lt: today },
    });
  }
  return parts.length === 1 ? parts[0] : { OR: parts };
}

/**
 * Offset mode: takes the status filter out of the generic query params and
 * returns how to add it to the built `where` (a quote filter needs two columns).
 */
export function salesOrderOffsetStatusFilter(
  queryParams: { filters?: unknown },
  raw: string | undefined,
) {
  const statuses = parseSalesOrderStatuses(raw || undefined);
  if (statuses) queryParams.filters = undefined;
  return <Where>(where: Where) =>
    statuses ? { AND: [where ?? {}, salesOrderStatusWhere(statuses)] } : where;
}

export function resolveSalesOrderCursorSort(
  sortField?: string,
  sortDirection?: string,
): ResolvedSalesOrderCursorRequest['sort'] {
  if (
    sortDirection !== undefined &&
    sortDirection !== 'asc' &&
    sortDirection !== 'desc'
  ) {
    throw listCursorSortUnsupportedException();
  }
  if (sortField === undefined) {
    if (sortDirection !== undefined) {
      throw listCursorSortUnsupportedException();
    }
    return {
      field: 'createdAt',
      direction: 'desc',
      config: SALES_ORDER_CURSOR_SORTS.createdAt,
    };
  }
  if (!Object.hasOwn(SALES_ORDER_CURSOR_SORTS, sortField)) {
    throw listCursorSortUnsupportedException();
  }
  const field = sortField as SalesOrderCursorSortField;
  return {
    field,
    direction: sortDirection ?? 'asc',
    config: SALES_ORDER_CURSOR_SORTS[field],
  };
}

export function resolveSalesOrderCursorLimit(limit?: string): number {
  return resolveListLimit(limit);
}

function parseRawParamsObject(rawParams: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawParams);
  } catch {
    throw listParamsUnsupportedException();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw listParamsUnsupportedException();
  }
  return parsed as Record<string, unknown>;
}

function assertParamsKeysAllowed(parsed: Record<string, unknown>): void {
  for (const key of Object.keys(parsed)) {
    if ((key === 'page' || key === 'pageSize') && parsed[key] !== undefined) {
      throw listCursorParamForbiddenException(`params.${key}`);
    }
    if (!ALLOWED_PARAMS_KEYS.has(key)) {
      throw listParamsUnsupportedException();
    }
  }
}

function assertArrayParamComponent(
  value: unknown,
  hasFlatOverride: boolean,
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    throw listParamsUnsupportedException();
  }
  if (!hasFlatOverride && value.length > 0) {
    throw listParamsUnsupportedException();
  }
}

function assertSearchParamComponent(
  value: unknown,
  hasFlatOverride: boolean,
): void {
  if (value === undefined) return;
  if (typeof value !== 'string' || !hasFlatOverride) {
    throw listParamsUnsupportedException();
  }
}

function validateCursorParamsJson(
  rawParams: string,
  overrides: { hasStatus: boolean; hasSearch: boolean; hasSortField: boolean },
): void {
  const parsed = parseRawParamsObject(rawParams);
  assertParamsKeysAllowed(parsed);
  assertArrayParamComponent(parsed.filters, overrides.hasStatus);
  assertSearchParamComponent(parsed.search, overrides.hasSearch);
  assertArrayParamComponent(parsed.sorting, overrides.hasSortField);
}

/**
 * Single pure resolver for Sales Orders cursor list and capped count.
 * Legacy status override is applied before checking remaining effective `params`.
 */
export function resolveSalesOrderCursorRequest(
  query: SalesOrderCursorQuery,
): ResolvedSalesOrderCursorRequest {
  if (query.page !== undefined) {
    throw listCursorParamForbiddenException('page');
  }
  if (query.pageSize !== undefined) {
    throw listCursorParamForbiddenException('pageSize');
  }

  const hasStatus = query.status !== undefined && query.status !== '';
  const hasSearch = query.search !== undefined && query.search !== '';
  const hasSortField = query.sortField !== undefined && query.sortField !== '';

  if (query.params !== undefined && query.params !== '') {
    validateCursorParamsJson(query.params, {
      hasStatus,
      hasSearch,
      hasSortField,
    });
  }

  const statuses = parseSalesOrderStatuses(query.status);

  const sort = resolveSalesOrderCursorSort(
    query.sortField,
    query.sortDirection,
  );

  return {
    statuses,
    search: hasSearch ? query.search : undefined,
    sort,
    limit: resolveSalesOrderCursorLimit(query.limit),
    cursor: query.cursor,
  };
}

export function salesOrderListFilterContext(
  resolved: Pick<ResolvedSalesOrderCursorRequest, 'search' | 'statuses'>,
) {
  return {
    search: resolved.search ?? '',
    status: resolved.statuses?.join(',') ?? '',
  };
}

export function buildSalesOrderListWhere(
  tenantId: string,
  siteId: string,
  resolved: Pick<ResolvedSalesOrderCursorRequest, 'search' | 'statuses'>,
): Prisma.SalesOrderWhereInput {
  const where: Prisma.SalesOrderWhereInput = {
    tenant_id: tenantId,
    site_id: siteId,
    invoice_only: false,
  };
  if (resolved.statuses) {
    // An OR of its own must not overwrite the search OR below.
    const status = salesOrderStatusWhere(resolved.statuses);
    Object.assign(where, status.OR ? { AND: [status] } : status);
  }
  if (resolved.search) {
    where.OR = [
      { order_number: { contains: resolved.search, mode: 'insensitive' } },
      {
        customer: {
          last_name: { contains: resolved.search, mode: 'insensitive' },
        },
      },
      {
        customer: {
          company_name: { contains: resolved.search, mode: 'insensitive' },
        },
      },
    ];
  }
  return where;
}
