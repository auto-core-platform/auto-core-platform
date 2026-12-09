import { BadRequestException } from '@nestjs/common';
import { InvoiceStatus, type Prisma } from '@prisma/client';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  LIST_STATUS_INVALID_CODE,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';

export const INVOICE_CURSOR_ENDPOINT = LIST_CURSOR_ENDPOINT.invoices;

/** Page size when the client sends no `limit`; the ceiling is the global list ceiling. */
const INVOICE_CURSOR_DEFAULT_LIMIT = 25;

/**
 * Cursor-capable invoice sorts. Customer name (relation), status and total are not approved for keyset paging and
 * stay on the unpaged list (ADR-0035 §3).
 */
export type InvoiceCursorSortField = 'invoice_number' | 'date';

const INVOICE_SORT_FIELD_ALIASES: Record<string, InvoiceCursorSortField> = {
  number: 'invoice_number',
};

const INVOICE_CURSOR_SORTS: Record<InvoiceCursorSortField, CursorSortConfig> = {
  // Drafts have no number yet: NULLS LAST in both directions, ordered by numeric draft_number_seq then id.
  invoice_number: {
    prismaField: 'invoice_number',
    valueKind: 'string',
    nullable: true,
    secondary: {
      prismaField: 'draft_number_seq',
      valueKind: 'int',
      nullable: true,
    },
  },
  date: {
    prismaField: 'date_day',
    valueKind: 'date',
    nullable: false,
    secondary: {
      prismaField: 'invoice_number',
      valueKind: 'string',
      nullable: true,
    },
  },
};

export type InvoiceListQuery = {
  search?: string;
  /** Comma-separated invoice statuses and/or the derived `OPEN` and `OVERDUE`. */
  status?: string;
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: string;
  cursor?: string;
};

/** Newest first, as the list page showed invoices before. */
export function resolveInvoiceCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const rawField = sortField ?? 'date';
  const field = Object.hasOwn(INVOICE_SORT_FIELD_ALIASES, rawField)
    ? INVOICE_SORT_FIELD_ALIASES[rawField]
    : rawField;
  if (!Object.hasOwn(INVOICE_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field: field as InvoiceCursorSortField,
    direction: sortDirection ?? (sortField ? 'asc' : 'desc'),
    config: INVOICE_CURSOR_SORTS[field as InvoiceCursorSortField],
  };
}

export function resolveInvoiceCursorLimit(limit?: string): number {
  const parsed = Number.parseInt(limit ?? '', 10);
  const requested = Number.isFinite(parsed)
    ? parsed
    : INVOICE_CURSOR_DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), GLOBAL_LIST_LIMIT_MAX);
}

/**
 * `OPEN` and `OVERDUE` are derived and need a remaining balance > 0 (credit notes and payments counted, like the
 * receivables): `OPEN` is an issued or finalized invoice, `OVERDUE` one whose due date has passed as well.
 */
const INVOICE_OVERDUE_FILTER = 'OVERDUE';
const INVOICE_OPEN_FILTER = 'OPEN';
const OVERDUE_BASE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
];

export type InvoiceStatusFilter = {
  statuses: InvoiceStatus[];
  overdue: boolean;
  open: boolean;
};

/** Parses the `status` query. Unknown values are rejected, never silently ignored. */
export function parseInvoiceStatusFilter(
  raw?: string,
): InvoiceStatusFilter | undefined {
  const values = (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (values.length === 0) {
    return undefined;
  }
  const valid = new Set<string>([
    ...Object.values(InvoiceStatus),
    INVOICE_OVERDUE_FILTER,
    INVOICE_OPEN_FILTER,
  ]);
  if (values.some((value) => !valid.has(value))) {
    throw new BadRequestException({
      code: LIST_STATUS_INVALID_CODE,
      message: 'The status filter value is not a valid invoice status.',
    });
  }
  return {
    statuses: Object.values(InvoiceStatus).filter((status) =>
      values.includes(status),
    ),
    overdue: values.includes(INVOICE_OVERDUE_FILTER),
    open: values.includes(INVOICE_OPEN_FILTER),
  };
}

export function invoiceListFilterContext(query: InvoiceListQuery) {
  const filter = parseInvoiceStatusFilter(query.status);
  return {
    search: query.search?.trim() ?? '',
    status: filter
      ? [
          ...filter.statuses,
          ...(filter.overdue ? [INVOICE_OVERDUE_FILTER] : []),
          ...(filter.open ? [INVOICE_OPEN_FILTER] : []),
        ]
      : [],
  };
}

/** Start of the current UTC day, the same cut-off the legacy open items use: due today is not overdue yet. */
function startOfUtcDay(now: Date): Date {
  return new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/** True when the filter needs the ids of invoices with a remaining balance (see {@link buildInvoiceListWhere}). */
export function invoiceListNeedsBalance(query: InvoiceListQuery): boolean {
  const filter = parseInvoiceStatusFilter(query.status);
  return Boolean(filter && (filter.open || filter.overdue));
}

function statusWhere(
  filter: InvoiceStatusFilter,
  now: Date,
  balanceIds: readonly string[],
): Prisma.InvoiceWhereInput {
  const overdueBefore = startOfUtcDay(now);
  return {
    OR: [
      ...(filter.statuses.length > 0
        ? [{ status: { in: filter.statuses } }]
        : []),
      ...(filter.open
        ? [
            {
              status: { in: OVERDUE_BASE_STATUSES },
              id: { in: [...balanceIds] },
            },
          ]
        : []),
      ...(filter.overdue
        ? [
            {
              status: { in: OVERDUE_BASE_STATUSES },
              due_date: { lt: overdueBefore },
              id: { in: [...balanceIds] },
            },
          ]
        : []),
    ],
  };
}

/** Search words must all hit the first name, last name or company name of the customer. */
function customerNameMatch(
  tenantId: string,
  words: string[],
): Prisma.InvoiceWhereInput {
  return {
    customer: {
      is: {
        tenant_id: tenantId,
        AND: words.map((word) => ({
          OR: [
            { first_name: { contains: word, mode: 'insensitive' as const } },
            { last_name: { contains: word, mode: 'insensitive' as const } },
            { company_name: { contains: word, mode: 'insensitive' as const } },
          ],
        })),
      },
    },
  };
}

/** Same fields the list page searched client-side: number, customer name and status. */
export function buildInvoiceListWhere(
  tenantId: string,
  query: InvoiceListQuery,
  now: Date = new Date(),
  /** Ids of issued or finalized invoices with a balance > 0; required for `OPEN` and `OVERDUE`. */
  balanceIds: readonly string[] = [],
): Prisma.InvoiceWhereInput {
  const statusFilter = parseInvoiceStatusFilter(query.status);
  const searchWhere = buildInvoiceSearchWhere(tenantId, query);
  if (!statusFilter) {
    return searchWhere;
  }
  return {
    tenant_id: tenantId,
    AND: [searchWhere, statusWhere(statusFilter, now, balanceIds)],
  };
}

function buildInvoiceSearchWhere(
  tenantId: string,
  query: InvoiceListQuery,
): Prisma.InvoiceWhereInput {
  const search = query.search?.trim();
  if (!search) {
    return { tenant_id: tenantId };
  }
  const upper = search.toUpperCase();
  const statuses = Object.values(InvoiceStatus).filter((status) =>
    status.includes(upper),
  );
  return {
    tenant_id: tenantId,
    OR: [
      { invoice_number: { contains: search, mode: 'insensitive' } },
      customerNameMatch(tenantId, search.split(/\s+/)),
      { draft_number: { contains: search, mode: 'insensitive' } },
      ...(statuses.length > 0 ? [{ status: { in: statuses } }] : []),
    ],
  };
}

/** Ids of issued or finalized invoices with a remaining balance > 0 (credit notes and payments counted). */
export async function findInvoiceIdsWithBalance(
  tx: { invoice: Pick<Prisma.TransactionClient['invoice'], 'findMany'> },
  tenantId: string,
): Promise<string[]> {
  const invoices = await tx.invoice.findMany({
    where: { tenant_id: tenantId, status: { in: OVERDUE_BASE_STATUSES } },
    select: { id: true, ...invoiceBalanceSelect(tenantId) },
  });
  return invoices
    .filter((invoice) => computeInvoiceBalance(invoice).outstanding.gt(0))
    .map((invoice) => invoice.id);
}
