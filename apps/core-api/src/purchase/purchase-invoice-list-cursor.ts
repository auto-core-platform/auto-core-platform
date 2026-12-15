import { escapeLike } from '../common/utils/like-escape.util.js';
import { BadRequestException } from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { parseSearchAmount } from '../bank-reconciliation/bank-transaction-search.js';
import {
  purchaseInvoiceDueWhere,
  type PurchaseInvoiceDueFilter,
} from './purchase-invoice-due.js';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  LIST_STATUS_INVALID_CODE,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';

export const PURCHASE_INVOICE_CURSOR_ENDPOINT =
  LIST_CURSOR_ENDPOINT.purchaseInvoices;

/** Block size of the infinite list; the ceiling is the global list ceiling. */
const PURCHASE_INVOICE_CURSOR_DEFAULT_LIMIT = 50;

/**
 * Cursor-capable incoming bill sorts (ADR-0035 §3): scalar, never-null columns of the row. `status` and
 * `total_amount` stay offset until plans justify them.
 */
const PURCHASE_INVOICE_CURSOR_SORTS: Record<
  'due_date' | 'invoice_date' | 'createdAt' | 'vendor_invoice_number',
  CursorSortConfig
> = {
  due_date: { prismaField: 'due_date', valueKind: 'date', nullable: false },
  invoice_date: {
    prismaField: 'invoice_date',
    valueKind: 'date',
    nullable: false,
  },
  createdAt: { prismaField: 'createdAt', valueKind: 'date', nullable: false },
  vendor_invoice_number: {
    prismaField: 'vendor_invoice_number',
    valueKind: 'string',
    nullable: false,
  },
};

type PurchaseInvoiceCursorSortField =
  keyof typeof PURCHASE_INVOICE_CURSOR_SORTS;

export type PurchaseInvoiceListFilters = {
  vendorId?: string;
  status?: PurchaseInvoiceStatus;
  search?: string;
  /** AUT-1531: `overdue` or `due_soon` narrows to posted bills by due date. */
  due?: PurchaseInvoiceDueFilter;
};

/** Cursor mode rejects an unknown status instead of letting the database enum cast fail. */
export function assertValidPurchaseInvoiceStatus(status?: string): void {
  if (status !== undefined && !Object.hasOwn(PurchaseInvoiceStatus, status)) {
    throw new BadRequestException({
      code: LIST_STATUS_INVALID_CODE,
      message: 'The status filter value is not a valid incoming bill status.',
    });
  }
}

export type PurchaseInvoiceCursorQuery = PurchaseInvoiceListFilters & {
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: string;
  cursor?: string;
};

/** Offset paging: NaN and non-positive values fall back to page 1 / 25 rows; a page holds at most 100 rows. */
export function resolvePurchaseInvoiceOffsetPaging(
  page?: string,
  pageSize?: string,
): { page: number; pageSize: number } {
  const pageNum = page ? parseInt(page, 10) : 1;
  const sizeNum = pageSize ? parseInt(pageSize, 10) : 25;
  return {
    page: Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1,
    pageSize:
      Number.isFinite(sizeNum) && sizeNum >= 1 ? Math.min(sizeNum, 100) : 25,
  };
}

/** Anything but `asc` or `desc` falls back to the default direction of the sort. */
export function parsePurchaseInvoiceSortDirection(
  value?: string,
): KeysetSortDirection | undefined {
  return value === 'asc' || value === 'desc' ? value : undefined;
}

/** Earliest due first, as the offset list showed incoming bills before. */
export function resolvePurchaseInvoiceCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const field = sortField ?? 'due_date';
  if (!Object.hasOwn(PURCHASE_INVOICE_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field,
    direction: sortDirection ?? 'asc',
    config:
      PURCHASE_INVOICE_CURSOR_SORTS[field as PurchaseInvoiceCursorSortField],
  };
}

export function resolvePurchaseInvoiceCursorLimit(limit?: string): number {
  const parsed = Number.parseInt(limit ?? '', 10);
  const requested = Number.isFinite(parsed)
    ? parsed
    : PURCHASE_INVOICE_CURSOR_DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), GLOBAL_LIST_LIMIT_MAX);
}

/** Exactly the filters the resolver applies; any change resets the cursor chain. */
export function purchaseInvoiceListFilterContext(
  query: PurchaseInvoiceListFilters,
) {
  return {
    vendorId: query.vendorId ?? '',
    status: query.status ?? '',
    due: query.due ?? '',
    search: normalizePurchaseInvoiceSearch(query.search) ?? '',
  };
}

/** Trimmed search text; blank means no search. */
export function normalizePurchaseInvoiceSearch(
  search?: string,
): string | undefined {
  if (search !== undefined && typeof search !== 'string') {
    throw new BadRequestException('The search value must be a single string.');
  }
  const trimmed = search?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * AUT-2346: a numeric search also matches the gross total. `763,20` / `763.20` match exactly, a whole
 * number such as `763` matches every total in that euro (763.00 up to 763.99).
 */
function purchaseInvoiceAmountCondition(
  search: string,
): Prisma.PurchaseInvoiceWhereInput[] {
  const amount = parseSearchAmount(search);
  if (!amount) return [];
  const value = new Prisma.Decimal(amount);
  if (amount.includes('.')) return [{ total_amount: value }];
  return [{ total_amount: { gte: value, lt: value.plus(1) } }];
}

/** Incoming bills carry no site column: visibility is the tenant, as in the offset list. */
export function buildPurchaseInvoiceListWhere(
  tenantId: string,
  query: PurchaseInvoiceListFilters,
  now: Date = new Date(),
): Prisma.PurchaseInvoiceWhereInput {
  const search = normalizePurchaseInvoiceSearch(query.search);
  return {
    tenant_id: tenantId,
    ...(query.vendorId && { vendor_id: query.vendorId }),
    ...(query.status && { status: query.status }),
    ...(query.due && purchaseInvoiceDueWhere(query.due, now)),
    // A due filter only applies to posted bills; any other status can match nothing.
    ...(query.due &&
      query.status &&
      query.status !== PurchaseInvoiceStatus.POSTED && { id: { in: [] } }),
    ...(search && {
      OR: [
        {
          vendor_invoice_number: {
            contains: escapeLike(search),
            mode: 'insensitive',
          },
        },
        {
          invoice_number: { contains: escapeLike(search), mode: 'insensitive' },
        },
        {
          vendor: {
            name: { contains: escapeLike(search), mode: 'insensitive' },
          },
        },
        ...purchaseInvoiceAmountCondition(search),
      ],
    }),
  };
}
