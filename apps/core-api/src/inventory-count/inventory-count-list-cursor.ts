import type { Prisma } from '@prisma/client';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';
import type { InventoryCountListQueryDto } from './dto/inventory-count-list-query.dto.js';

export const INVENTORY_COUNT_CURSOR_ENDPOINT =
  LIST_CURSOR_ENDPOINT.inventoryCounts;

const INVENTORY_COUNT_CURSOR_DEFAULT_LIMIT = 50;

/** Newest first: `createdAt DESC, id DESC`, the order of the former capped list. */
const INVENTORY_COUNT_CURSOR_SORTS: Record<'createdAt', CursorSortConfig> = {
  createdAt: { prismaField: 'createdAt', valueKind: 'date', nullable: false },
};

export type InventoryCountListFilters = Pick<
  InventoryCountListQueryDto,
  'search' | 'status' | 'effectiveFrom' | 'effectiveTo'
>;

export type InventoryCountCursorQuery = InventoryCountListFilters & {
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: string;
  cursor?: string;
  page?: number;
  pageSize?: number;
};

/** Offset paging parameters never mix into a cursor chain (400 `LIST_CURSOR_PARAM_FORBIDDEN`). */
export function assertNoInventoryCountOffsetParams(
  query: Pick<InventoryCountCursorQuery, 'page' | 'pageSize'>,
): void {
  for (const param of ['page', 'pageSize'] as const) {
    if (query[param] !== undefined) {
      throw listCursorParamForbiddenException(param);
    }
  }
}

export function resolveInventoryCountCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const field = sortField ?? 'createdAt';
  if (!Object.hasOwn(INVENTORY_COUNT_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field,
    direction: sortDirection ?? 'desc',
    config: INVENTORY_COUNT_CURSOR_SORTS[field as 'createdAt'],
  };
}

export function resolveInventoryCountCursorLimit(limit?: string): number {
  const parsed = Number.parseInt(limit ?? '', 10);
  const requested = Number.isFinite(parsed)
    ? parsed
    : INVENTORY_COUNT_CURSOR_DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), GLOBAL_LIST_LIMIT_MAX);
}

/** Exactly the filters the resolver applies; any change resets the cursor chain. */
export function inventoryCountListFilterContext(
  query: InventoryCountListFilters,
) {
  return {
    search: query.search?.trim() ?? '',
    status: query.status ?? '',
    effectiveFrom: query.effectiveFrom ?? '',
    effectiveTo: query.effectiveTo ?? '',
  };
}

function dateOnly(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

/** Tenant and active site always; search (number, description), status and stocktake-date range on top. */
export function buildInventoryCountCursorWhere(
  tenantId: string,
  siteId: string,
  query: InventoryCountListFilters,
): Prisma.InventoryCountWhereInput {
  const search = query.search?.trim();
  const effective: Prisma.DateTimeFilter = {};
  if (query.effectiveFrom) effective.gte = dateOnly(query.effectiveFrom);
  if (query.effectiveTo) effective.lte = dateOnly(query.effectiveTo);
  return {
    tenant_id: tenantId,
    site_id: siteId,
    ...(query.status ? { status: query.status } : {}),
    ...(Object.keys(effective).length > 0 ? { effective_date: effective } : {}),
    ...(search
      ? {
          OR: [
            { count_number: { contains: search, mode: 'insensitive' } },
            { description: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}
