import type { Prisma } from '@prisma/client';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';
import type { TyreSetListQueryDto } from './dto/tyre-set-list-query.dto.js';
import {
  buildTyreSetListWhere,
  type TyreSetFeeOpenPeriod,
} from './tyre-set-list.query.js';

export const TYRE_SET_CURSOR_ENDPOINT = LIST_CURSOR_ENDPOINT.tyreSets;

/** Block size of the infinite list; the ceiling is the global list ceiling. */
const TYRE_SET_CURSOR_DEFAULT_LIMIT = 50;

/**
 * Cursor-capable tyre set sorts (ADR-0035 §3): scalar, never-null columns of the row. The offset list sorts by
 * more columns (tyre-set-list.sort.ts); `updatedAt` is the only cursor sort.
 */
const TYRE_SET_CURSOR_SORTS: Record<'updatedAt', CursorSortConfig> = {
  updatedAt: { prismaField: 'updatedAt', valueKind: 'date', nullable: false },
};

export type TyreSetListFilters = Pick<
  TyreSetListQueryDto,
  | 'customerId'
  | 'vehicleSearch'
  | 'search'
  | 'locationId'
  | 'season'
  | 'status'
  | 'dueFrom'
  | 'dueTo'
  | 'feeOpen'
>;

export type TyreSetCursorQuery = TyreSetListFilters & {
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: string;
  cursor?: string;
  page?: number;
  pageSize?: number;
};

/** Offset paging parameters never mix into a cursor chain (400 `LIST_CURSOR_PARAM_FORBIDDEN`). */
export function assertNoTyreSetOffsetParams(
  query: Pick<TyreSetCursorQuery, 'page' | 'pageSize'>,
): void {
  for (const param of ['page', 'pageSize'] as const) {
    if (query[param] !== undefined) {
      throw listCursorParamForbiddenException(param);
    }
  }
}

/** Last changed first: `updatedAt DESC, id DESC`, the order of the offset list. */
export function resolveTyreSetCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const field = sortField ?? 'updatedAt';
  if (!Object.hasOwn(TYRE_SET_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field,
    direction: sortDirection ?? 'desc',
    config: TYRE_SET_CURSOR_SORTS[field as 'updatedAt'],
  };
}

export function resolveTyreSetCursorLimit(limit?: string): number {
  const parsed = Number.parseInt(limit ?? '', 10);
  const requested = Number.isFinite(parsed)
    ? parsed
    : TYRE_SET_CURSOR_DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), GLOBAL_LIST_LIMIT_MAX);
}

/** Exactly the filters the resolver applies; any change resets the cursor chain. */
export function tyreSetListFilterContext(query: TyreSetListFilters) {
  return {
    customerId: query.customerId ?? '',
    vehicleSearch: query.vehicleSearch ?? '',
    search: query.search ?? '',
    locationId: query.locationId ?? '',
    season: query.season ?? '',
    status: query.status ?? '',
    dueFrom: query.dueFrom ?? '',
    dueTo: query.dueTo ?? '',
    ...(query.feeOpen ? { feeOpen: true } : {}),
  };
}

/** Same visibility as the offset list: tenant and active site, same filters. */
export function buildTyreSetCursorWhere(
  tenantId: string,
  siteId: string,
  query: TyreSetListFilters,
  feeOpenPeriod?: TyreSetFeeOpenPeriod,
): Prisma.TyreSetWhereInput {
  return buildTyreSetListWhere(tenantId, siteId, query, feeOpenPeriod);
}
