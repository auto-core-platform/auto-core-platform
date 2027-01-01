import { BadRequestException } from '@nestjs/common';
import {
  InvoiceDeliveryState,
  InvoiceStatus,
  type Prisma,
} from '@prisma/client';
import { computeInvoiceBalance } from '../finance/receivables/invoice-balance.js';
import {
  loadInvoiceSettlements,
  type InvoiceSettlementReader,
} from '../finance/receivables/invoice-settlements.js';
import {
  resolveListLimit,
  LIST_CURSOR_ENDPOINT,
  LIST_STATUS_INVALID_CODE,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';
import { calendarDateInTimeZone } from './helpers/invoice-number.helpers.js';
import { vehicleSearchConditions } from '../customer/customer-search-where.js';
import {
  compactDocumentNumber,
  compactNumberPattern,
  parseSearchDate,
} from '../common/utils/document-search.util.js';
import { chunkArray } from '../common/utils/promise.util.js';
import { escapeLike } from '../common/utils/like-escape.util.js';

export const INVOICE_CURSOR_ENDPOINT = LIST_CURSOR_ENDPOINT.invoices;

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
  /** Comma-separated invoice statuses and/or the derived `OPEN`, `OVERDUE` and `UNSENT`. */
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
  return resolveListLimit(limit);
}

/**
 * `OPEN` and `OVERDUE` are derived and need a remaining balance > 0 (credit notes and payments counted, like the
 * receivables): `OPEN` is an issued or finalized invoice, `OVERDUE` one whose due date has passed as well.
 */
const INVOICE_OVERDUE_FILTER = 'OVERDUE';
const INVOICE_OPEN_FILTER = 'OPEN';
/** AUT-3332: issued, but neither sent by e-mail nor handed over. */
const INVOICE_UNSENT_FILTER = 'UNSENT';
const UNSENT_BASE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PAID,
];
const OVERDUE_BASE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
];

export type InvoiceStatusFilter = {
  statuses: InvoiceStatus[];
  overdue: boolean;
  open: boolean;
  unsent: boolean;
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
    INVOICE_UNSENT_FILTER,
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
    unsent: values.includes(INVOICE_UNSENT_FILTER),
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
          ...(filter.unsent ? [INVOICE_UNSENT_FILTER] : []),
        ]
      : [],
  };
}

/** Start of the current Vienna calendar day as a date stamp: due today is not overdue yet (ADR-0045). */
function startOfViennaDay(now: Date): Date {
  return new Date(`${calendarDateInTimeZone(now)}T00:00:00.000Z`);
}

/** True when the filter needs the ids of invoices with a remaining balance (see {@link buildInvoiceListWhere}). */
export function invoiceListNeedsBalance(query: InvoiceListQuery): boolean {
  const filter = parseInvoiceStatusFilter(query.status);
  return Boolean(filter && (filter.open || filter.overdue));
}

/** The same facts per row, for the unpaged list that filters in the browser. */
export function invoiceDeliveryInclude(tenantId: string) {
  return {
    deliveries: {
      where: { tenant_id: tenantId, state: InvoiceDeliveryState.SENT },
      select: { id: true },
      take: 1,
    },
    eInvoiceDocument: {
      select: {
        dispatches: {
          where: { operation: 'EMAIL', state: 'SENT' },
          select: { id: true },
          take: 1,
        },
      },
    },
  } satisfies Prisma.InvoiceInclude;
}

/** Replaces the included delivery rows by the `is_unsent` flag of the `UNSENT` filter. */
export function withUnsentFlag<
  T extends {
    status: InvoiceStatus;
    deliveries?: unknown[];
    eInvoiceDocument?: { dispatches: unknown[] } | null;
  },
>({ deliveries, eInvoiceDocument, ...invoice }: T) {
  return {
    ...invoice,
    is_unsent:
      UNSENT_BASE_STATUSES.includes(invoice.status) &&
      !deliveries?.length &&
      !eInvoiceDocument?.dispatches.length,
  };
}

/** No delivery record and no e-invoice that left. */
function unsentWhere(tenantId: string): Prisma.InvoiceWhereInput {
  return {
    status: { in: UNSENT_BASE_STATUSES },
    deliveries: {
      none: { tenant_id: tenantId, state: InvoiceDeliveryState.SENT },
    },
    NOT: {
      eInvoiceDocument: {
        is: {
          tenant_id: tenantId,
          dispatches: { some: { operation: 'EMAIL', state: 'SENT' } },
        },
      },
    },
  };
}

function statusWhere(
  filter: InvoiceStatusFilter,
  now: Date,
  balanceIds: readonly string[],
  tenantId: string,
): Prisma.InvoiceWhereInput {
  const overdueBefore = startOfViennaDay(now);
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
      // OPEN covers every OVERDUE row; a second copy of the id list would only use up bind parameters (AUT-4935).
      ...(filter.overdue && !filter.open
        ? [
            {
              status: { in: OVERDUE_BASE_STATUSES },
              due_date: { lt: overdueBefore },
              id: { in: [...balanceIds] },
            },
          ]
        : []),
      ...(filter.unsent ? [unsentWhere(tenantId)] : []),
    ],
  };
}

/** `contains` that treats `%` and `_` as normal characters. */
function containsText(value: string) {
  return { contains: escapeLike(value), mode: 'insensitive' as const };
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
            { first_name: containsText(word) },
            { last_name: containsText(word) },
            { company_name: containsText(word) },
          ],
        })),
      },
    },
  };
}

/**
 * Searches number, customer name, vehicle plate/VIN, origin order number, gross amount, invoice date and line text.
 */
export function buildInvoiceListWhere(
  tenantId: string,
  query: InvoiceListQuery,
  now: Date = new Date(),
  /** Ids of issued or finalized invoices with a balance > 0; required for `OPEN` and `OVERDUE`. */
  balanceIds: readonly string[] = [],
  /** Ids from {@link findInvoiceIdsByCompactNumber}. */
  numberIds: readonly string[] = [],
): Prisma.InvoiceWhereInput {
  const statusFilter = parseInvoiceStatusFilter(query.status);
  const searchWhere = buildInvoiceSearchWhere(tenantId, query, numberIds);
  if (!statusFilter) {
    return searchWhere;
  }
  return {
    tenant_id: tenantId,
    AND: [searchWhere, statusWhere(statusFilter, now, balanceIds, tenantId)],
  };
}

/**
 * Exact gross amount from a typed search: `1068`, `1068.00`, `1068,00` and `1.068,00` all give `1068.00`.
 * Dots only as grouping (`1.068`, `1.068.000`) are thousands separators, as in the German UI.
 */
export function parseInvoiceSearchAmount(search: string): string | null {
  const raw = search.replace(/\s|€/g, '');
  if (!/^\d[\d.,]*$/.test(raw)) {
    return null;
  }
  const lastComma = raw.lastIndexOf(',');
  const lastDot = raw.lastIndexOf('.');
  let integer = raw;
  let fraction = '';
  const groupedThousands = lastComma < 0 && /^\d{1,3}(\.\d{3})+$/.test(raw);
  if (!groupedThousands && (lastComma >= 0 || lastDot >= 0)) {
    const decimalAt = Math.max(lastComma, lastDot);
    integer = raw.slice(0, decimalAt);
    if (integer.includes(raw[decimalAt])) {
      return null;
    }
    fraction = raw.slice(decimalAt + 1);
  }
  integer = integer.replace(/[.,]/g, '');
  if (!/^\d+$/.test(integer) || !/^\d{0,2}$/.test(fraction)) {
    return null;
  }
  return `${integer}.${fraction.padEnd(2, '0')}`;
}

/** Ids per list in one query, well below the limit of 32,767 bind parameters. */
export const INVOICE_ID_CHUNK = 10_000;

/** Shortest search that is looked up in the line text; shorter input would hit nearly every invoice. */
const MIN_LINE_TEXT_LENGTH = 3;
/** A VIN or a fragment of it. Any letter: stored test and foreign VINs may hold I, O or Q. */
const VIN_SEARCH_RE = /^[A-Z0-9]{6,17}$/i;

/** Plate or VIN of the invoice vehicle. */
function invoiceVehicleMatches(
  tenantId: string,
  search: string,
): Prisma.InvoiceWhereInput[] {
  const or: Prisma.VehicleWhereInput[] = vehicleSearchConditions(search).filter(
    (condition) => !condition.vin,
  );
  const vin = search.replace(/\s+/g, '');
  if (VIN_SEARCH_RE.test(vin)) {
    or.push({ vin: containsText(vin) });
  }
  return or.length > 0
    ? [{ vehicle: { is: { tenant_id: tenantId, OR: or } } }]
    : [];
}

/** Vehicle, origin order number, exact gross amount, invoice date and line text. */
function invoiceReferenceMatches(
  tenantId: string,
  search: string,
): Prisma.InvoiceWhereInput[] {
  const orderNumber = {
    is: { tenant_id: tenantId, order_number: containsText(search) },
  };
  const matches: Prisma.InvoiceWhereInput[] = [
    ...invoiceVehicleMatches(tenantId, search),
    // AUT-3333: the hidden order of a free invoice is not searchable.
    { sales_order: { is: { ...orderNumber.is, invoice_only: false } } },
    { workshop_order: orderNumber },
  ];
  const amount = parseInvoiceSearchAmount(search);
  if (amount) {
    matches.push({ total_gross: amount });
  }
  const date = parseSearchDate(search);
  if (date) {
    matches.push({ date_day: date });
  }
  if (search.length >= MIN_LINE_TEXT_LENGTH) {
    matches.push({
      items: {
        some: { tenant_id: tenantId, description: containsText(search) },
      },
    });
  }
  return matches;
}

function buildInvoiceSearchWhere(
  tenantId: string,
  query: InvoiceListQuery,
  numberIds: readonly string[],
): Prisma.InvoiceWhereInput {
  const search = query.search?.trim();
  if (!search) {
    return { tenant_id: tenantId };
  }
  return {
    tenant_id: tenantId,
    OR: [
      { invoice_number: containsText(search) },
      customerNameMatch(tenantId, search.split(/\s+/)),
      { draft_number: containsText(search) },
      ...invoiceReferenceMatches(tenantId, search),
      ...(numberIds.length > 0 ? [{ id: { in: [...numberIds] } }] : []),
    ],
  };
}

/**
 * Ids of invoices whose own or origin order number contains the search once spaces, hyphens and case are ignored
 * (`re267` finds `RE-26-7`).
 */
export async function findInvoiceIdsByCompactNumber(
  tx: { invoice: Pick<Prisma.TransactionClient['invoice'], 'findMany'> },
  tenantId: string,
  search?: string,
): Promise<string[]> {
  const pattern = compactNumberPattern(search?.trim() ?? '');
  if (!pattern) {
    return [];
  }
  // Not escaped: the `%` between the characters are the wildcards, and the pattern holds no other ones.
  const like = { contains: pattern, mode: 'insensitive' as const };
  const order = { is: { tenant_id: tenantId, order_number: like } };
  const candidates = await tx.invoice.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        { invoice_number: like },
        { draft_number: like },
        { sales_order: { is: { ...order.is, invoice_only: false } } },
        { workshop_order: order },
      ],
    },
    select: { id: true, invoice_number: true, draft_number: true },
  });
  const needle = compactDocumentNumber(search as string);
  const matches = (number?: string | null) =>
    Boolean(number && compactDocumentNumber(number).includes(needle));
  const ownHits = candidates.filter(
    (invoice) =>
      matches(invoice.invoice_number) || matches(invoice.draft_number),
  );
  const hits = new Set(ownHits.map((invoice) => invoice.id));
  const others = candidates.filter((invoice) => !hits.has(invoice.id));
  // In blocks: the nested select of the orders binds one value per invoice (AUT-4935).
  for (const block of chunkArray(others, INVOICE_ID_CHUNK)) {
    const invoices = await tx.invoice.findMany({
      where: { tenant_id: tenantId, id: { in: block.map(({ id }) => id) } },
      select: {
        id: true,
        sales_order: { select: { order_number: true, invoice_only: true } },
        workshop_order: { select: { order_number: true } },
      },
    });
    for (const { id, sales_order, workshop_order } of invoices) {
      // AUT-3333: a row found by another number must not match its hidden order.
      const salesNumber = sales_order?.invoice_only
        ? null
        : sales_order?.order_number;
      if (matches(salesNumber) || matches(workshop_order?.order_number)) {
        hits.add(id);
      }
    }
  }
  return [...hits];
}

/** Ids of issued or finalized invoices with a remaining balance > 0 (credit notes and payments counted). */
export async function findInvoiceIdsWithBalance(
  tx: InvoiceSettlementReader & {
    invoice: Pick<Prisma.TransactionClient['invoice'], 'findMany'>;
  },
  tenantId: string,
): Promise<string[]> {
  const where: Prisma.InvoiceWhereInput = {
    tenant_id: tenantId,
    status: { in: OVERDUE_BASE_STATUSES },
  };
  const invoices = await tx.invoice.findMany({
    where,
    select: { id: true, total_gross: true },
  });
  const settlementsOf = await loadInvoiceSettlements(tx, tenantId, where);
  return invoices
    .filter((invoice) =>
      computeInvoiceBalance({
        total_gross: invoice.total_gross,
        ...settlementsOf(invoice.id),
      }).outstanding.gt(0),
    )
    .map((invoice) => invoice.id);
}
