import type { Prisma } from '@prisma/client';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';

export const VENDOR_CURSOR_ENDPOINT = LIST_CURSOR_ENDPOINT.vendors;

/** Block size of the infinite list; the ceiling is the global list ceiling. */
const VENDOR_CURSOR_DEFAULT_LIMIT = 50;

/**
 * Cursor-capable supplier sorts (ADR-0035 §3): scalar, never-null columns of the row. `email` and
 * `account_number` have no ordered index and stay offset.
 */
const VENDOR_CURSOR_SORTS: Record<'name' | 'createdAt', CursorSortConfig> = {
  name: { prismaField: 'name', valueKind: 'string', nullable: false },
  createdAt: { prismaField: 'createdAt', valueKind: 'date', nullable: false },
};

type VendorCursorSortField = keyof typeof VENDOR_CURSOR_SORTS;

/** `includeInactive` shows deactivated suppliers too (AUT-1835); the default list hides them. */
export type VendorListFilters = { search?: string; includeInactive?: boolean };

/** Query string flag: only the literal `true` opts in. */
export function parseIncludeInactive(value?: string): boolean {
  return value === 'true';
}

export type VendorCursorQuery = VendorListFilters & {
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: string;
  cursor?: string;
  page?: string;
  pageSize?: string;
};

/** Offset paging parameters never mix into a cursor chain (400 `LIST_CURSOR_PARAM_FORBIDDEN`). */
export function assertNoVendorOffsetParams(
  query: Pick<VendorCursorQuery, 'page' | 'pageSize'>,
): void {
  for (const param of ['page', 'pageSize'] as const) {
    if (query[param] !== undefined) {
      throw listCursorParamForbiddenException(param);
    }
  }
}

/** Anything but `asc` or `desc` falls back to the default direction of the sort. */
export function parseVendorSortDirection(
  value?: string,
): KeysetSortDirection | undefined {
  return value === 'asc' || value === 'desc' ? value : undefined;
}

/** A to Z by name, as the unsorted offset list showed suppliers before. */
export function resolveVendorCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const field = sortField ?? 'name';
  if (!Object.hasOwn(VENDOR_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field,
    direction: sortDirection ?? 'asc',
    config: VENDOR_CURSOR_SORTS[field as VendorCursorSortField],
  };
}

export function resolveVendorCursorLimit(limit?: string): number {
  const parsed = Number.parseInt(limit ?? '', 10);
  const requested = Number.isFinite(parsed)
    ? parsed
    : VENDOR_CURSOR_DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), GLOBAL_LIST_LIMIT_MAX);
}

/** Exactly the filters the resolver applies; any change resets the cursor chain. */
export function vendorListFilterContext(query: VendorListFilters) {
  return {
    search: query.search ?? '',
    includeInactive: query.includeInactive === true,
  };
}

/** Same visibility as the offset list: the tenant's active suppliers (all with `includeInactive`); search covers name, email and account number. */
export function buildVendorCursorWhere(
  tenantId: string,
  query: VendorListFilters,
): Prisma.VendorWhereInput {
  const visibility: Prisma.VendorWhereInput = query.includeInactive
    ? { tenant_id: tenantId }
    : { tenant_id: tenantId, is_active: true };
  if (!query.search) {
    return visibility;
  }
  return {
    ...visibility,
    OR: (['name', 'email', 'account_number'] as const).map((field) => ({
      [field]: { contains: query.search, mode: 'insensitive' as const },
    })),
  };
}
