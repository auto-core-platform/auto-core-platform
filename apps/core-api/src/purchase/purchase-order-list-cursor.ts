import { escapeLike } from '../common/utils/like-escape.util.js';
import { PurchaseOrderStatus, type Prisma } from '@prisma/client';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';

export const PURCHASE_ORDER_CURSOR_ENDPOINT =
  LIST_CURSOR_ENDPOINT.purchaseOrders;

/** Block size of the infinite list; the ceiling is the global list ceiling. */
const PURCHASE_ORDER_CURSOR_DEFAULT_LIMIT = 50;

/**
 * Cursor-capable purchase order sorts (ADR-0035 §3): scalar, never-null columns of the row. `status`, the
 * vendor name (relation) and the amount (computed) stay offset.
 */
const PURCHASE_ORDER_CURSOR_SORTS: Record<
  'createdAt' | 'order_number',
  CursorSortConfig
> = {
  createdAt: { prismaField: 'createdAt', valueKind: 'date', nullable: false },
  order_number: {
    prismaField: 'order_number',
    valueKind: 'string',
    nullable: false,
  },
};

type PurchaseOrderCursorSortField = keyof typeof PURCHASE_ORDER_CURSOR_SORTS;

export type PurchaseOrderListFilters = {
  status?: string;
  search?: string;
};

export type PurchaseOrderCursorQuery = PurchaseOrderListFilters & {
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: string;
  cursor?: string;
  page?: number;
  pageSize?: number;
};

/** Offset paging parameters never mix into a cursor chain (400 `LIST_CURSOR_PARAM_FORBIDDEN`). */
export function assertNoPurchaseOrderOffsetParams(
  query: Pick<PurchaseOrderCursorQuery, 'page' | 'pageSize'>,
): void {
  for (const param of ['page', 'pageSize'] as const) {
    if (query[param] !== undefined) {
      throw listCursorParamForbiddenException(param);
    }
  }
}

/** Newest first: `createdAt DESC, id DESC` (the offset list's default order) unless the client picks a direction. */
export function resolvePurchaseOrderCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const field = sortField ?? 'createdAt';
  if (!Object.hasOwn(PURCHASE_ORDER_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field,
    direction: sortDirection ?? (sortField ? 'asc' : 'desc'),
    config: PURCHASE_ORDER_CURSOR_SORTS[field as PurchaseOrderCursorSortField],
  };
}

export function resolvePurchaseOrderCursorLimit(limit?: string): number {
  const parsed = Number.parseInt(limit ?? '', 10);
  const requested = Number.isFinite(parsed)
    ? parsed
    : PURCHASE_ORDER_CURSOR_DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), GLOBAL_LIST_LIMIT_MAX);
}

/** Derived list filter: an open (sent or partly received) order whose delivery day has passed. */
export const PURCHASE_ORDER_OVERDUE_FILTER = 'OVERDUE';

/** Delivery day is a calendar date: due today is not overdue yet (same UTC cut-off as the invoice list). */
export function purchaseOrderOverdueWhere(
  now: Date = new Date(),
): Prisma.PurchaseOrderWhereInput {
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  return {
    status: { in: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL] },
    expected_delivery_date: { lt: today },
  };
}

/** Exactly the filters the resolver applies; any change resets the cursor chain. */
export function purchaseOrderListFilterContext(
  query: PurchaseOrderListFilters,
) {
  return { search: query.search ?? '', status: query.status ?? '' };
}

/** Same visibility as the offset list: tenant and active site; `open` is the not yet completed orders. */
export function buildPurchaseOrderCursorWhere(
  tenantId: string,
  siteId: string,
  query: PurchaseOrderListFilters,
): Prisma.PurchaseOrderWhereInput {
  const where: Prisma.PurchaseOrderWhereInput = {
    tenant_id: tenantId,
    site_id: siteId,
  };
  if (query.status === PURCHASE_ORDER_OVERDUE_FILTER) {
    Object.assign(where, purchaseOrderOverdueWhere());
  } else if (query.status === 'open') {
    where.status = {
      in: [
        PurchaseOrderStatus.DRAFT,
        PurchaseOrderStatus.SENT,
        PurchaseOrderStatus.PARTIAL,
      ],
    };
  } else if (query.status === 'in_transit') {
    where.status = {
      in: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL],
    };
  } else if (query.status && query.status !== 'all') {
    where.status = query.status as PurchaseOrderStatus;
  }
  if (query.search) {
    where.OR = [
      {
        order_number: {
          contains: escapeLike(query.search),
          mode: 'insensitive',
        },
      },
      {
        vendor: {
          name: { contains: escapeLike(query.search), mode: 'insensitive' },
        },
      },
      {
        // Part number of a line (AUT-2575).
        items: {
          some: {
            catalog_item: {
              sku: { contains: escapeLike(query.search), mode: 'insensitive' },
            },
          },
        },
      },
    ];
  }
  return where;
}
