import { escapeLike } from '../common/utils/like-escape.util.js';
import type { Prisma } from '@prisma/client';
import {
  resolveListLimit,
  LIST_CURSOR_ENDPOINT,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';

export const VENDOR_CURSOR_ENDPOINT = LIST_CURSOR_ENDPOINT.vendors;

/**
 * Cursor-capable supplier sorts (ADR-0035 §3): scalar, never-null columns of the row. `email` and
 * `account_number` have no ordered index and stay offset.
 */
const VENDOR_CURSOR_SORTS: Record<'name' | 'createdAt', CursorSortConfig> = {
  name: { prismaField: 'name', valueKind: 'string', nullable: false },
  createdAt: { prismaField: 'createdAt', valueKind: 'date', nullable: false },
};

type VendorCursorSortField = keyof typeof VENDOR_CURSOR_SORTS;

/**
 * `brandIds` is the comma-joined `brandIds` query value: a supplier matches when it carries any of the brands.
 * `includeInactive` shows deactivated suppliers too (AUT-1835); the default list hides them.
 */
export type VendorListFilters = {
  search?: string;
  brandIds?: string;
  includeInactive?: boolean;
};

/** Query string flag: only the literal `true` opts in. */
export function parseIncludeInactive(value?: string): boolean {
  return value === 'true';
}

/** Positive integer brand ids of a comma-joined query value; anything else is dropped. */
export function parseVendorBrandIds(value?: string): number[] {
  const ids = (value ?? '')
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((id) => Number.isInteger(id) && id > 0);
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** Tenant-scoped supplier restriction by brand; the brand relation is the supplier's `supportedBrands`. */
export function vendorBrandWhere(
  brandIds?: string,
): Prisma.VendorWhereInput | undefined {
  const ids = parseVendorBrandIds(brandIds);
  return ids.length > 0
    ? { supportedBrands: { some: { id: { in: ids } } } }
    : undefined;
}

/** Offset list restriction: {@link vendorBrandWhere} (any of the brands) and every one of `requiredBrandIds` (AUT-2782), which a supplier without brands meets. */
export function vendorOffsetBrandWhere(
  brandIds?: string,
  requiredBrandIds?: string,
): Prisma.VendorWhereInput | undefined {
  const anyOf = vendorBrandWhere(brandIds);
  const allOf = parseVendorBrandIds(requiredBrandIds).map((id) => ({
    supportedBrands: { some: { id } },
  }));
  if (allOf.length === 0) return anyOf;
  // AUT-4351: a supplier without assigned brands carries every required brand.
  const required = { OR: [{ supportedBrands: { none: {} } }, { AND: allOf }] };
  return anyOf ? { AND: [anyOf, required] } : required;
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
  return resolveListLimit(limit);
}

/** Exactly the filters the resolver applies; any change resets the cursor chain. */
export function vendorListFilterContext(query: VendorListFilters) {
  return {
    search: query.search ?? '',
    brandIds: parseVendorBrandIds(query.brandIds),
    includeInactive: query.includeInactive === true,
  };
}

/** Same visibility as the offset list: the tenant's active suppliers (all with `includeInactive`); search covers name, email and account number, brandIds narrows to suppliers carrying any of the brands. */
export function buildVendorCursorWhere(
  tenantId: string,
  query: VendorListFilters,
): Prisma.VendorWhereInput {
  const brand = vendorBrandWhere(query.brandIds);
  const visibility: Prisma.VendorWhereInput = query.includeInactive
    ? { tenant_id: tenantId }
    : { tenant_id: tenantId, is_active: true };
  const term = query.search;
  const search: Prisma.VendorWhereInput | undefined = term
    ? {
        OR: (['name', 'email', 'account_number'] as const).map((field) => ({
          [field]: {
            contains: escapeLike(term),
            mode: 'insensitive' as const,
          },
        })),
      }
    : undefined;
  if (search && brand) {
    return { ...visibility, AND: [search, brand] };
  }
  return { ...visibility, ...(search ?? brand) };
}
