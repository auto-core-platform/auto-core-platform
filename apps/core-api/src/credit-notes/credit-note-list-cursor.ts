import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';
import type { CreditNoteStatus, Prisma } from '@prisma/client';
import { customerNameWhere } from '../search/providers/customer-match.js';

export const CREDIT_NOTE_CURSOR_ENDPOINT = LIST_CURSOR_ENDPOINT.creditNotes;

/** Block size of the infinite list; the ceiling is the global list ceiling. */
const CREDIT_NOTE_CURSOR_DEFAULT_LIMIT = 50;

/**
 * Cursor-capable credit note sorts (ADR-0035 §3): `createdAt` (the offset default, newest first) and the
 * document `date` (`@db.Date`, never null). `credit_number` (nullable, drafts) stays offset.
 */
const CREDIT_NOTE_CURSOR_SORTS: Record<'createdAt' | 'date', CursorSortConfig> =
  {
    createdAt: { prismaField: 'createdAt', valueKind: 'date', nullable: false },
    date: { prismaField: 'date', valueKind: 'date', nullable: false },
  };

export type CreditNoteCursorQuery = {
  search?: string;
  originalInvoiceId?: string;
  status?: CreditNoteStatus;
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: number;
  cursor?: string;
  page?: number;
};

/** Offset paging parameters never mix into a cursor chain (400 `LIST_CURSOR_PARAM_FORBIDDEN`). */
export function assertNoCreditNoteOffsetParams(
  query: CreditNoteCursorQuery,
): void {
  if (query.page !== undefined) {
    throw listCursorParamForbiddenException('page');
  }
}

/** Newest first: `createdAt DESC, id DESC` unless the client picks a sort. */
export function resolveCreditNoteCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const field = sortField ?? 'createdAt';
  if (!Object.hasOwn(CREDIT_NOTE_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field,
    direction: sortDirection ?? 'desc',
    config: CREDIT_NOTE_CURSOR_SORTS[field as 'createdAt' | 'date'],
  };
}

export function resolveCreditNoteCursorLimit(limit?: number): number {
  const requested = Number.isFinite(limit)
    ? (limit as number)
    : CREDIT_NOTE_CURSOR_DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), GLOBAL_LIST_LIMIT_MAX);
}

/** Exactly the filters the resolver applies; any change resets the cursor chain. */
export function creditNoteListFilterContext(
  query: Pick<CreditNoteCursorQuery, 'search' | 'originalInvoiceId' | 'status'>,
) {
  return {
    search: query.search?.trim() ?? '',
    originalInvoiceId: query.originalInvoiceId ?? '',
    status: query.status ?? '',
  };
}

/** Like the Cmd+K provider: the original invoice number or the invoice customer's name (every term must hit). */
function originalInvoiceSearchWhere(
  tenantId: string,
  search: string,
): Prisma.CreditNoteWhereInput {
  const terms = search.split(/\s+/).filter(Boolean);
  return {
    original_invoice: {
      tenant_id: tenantId,
      OR: [
        { invoice_number: { contains: search, mode: 'insensitive' } },
        {
          customer: {
            tenant_id: tenantId,
            ...customerNameWhere('contains', terms),
          },
        },
      ],
    },
  };
}

/** Same visibility as the offset list: tenant and active site, optional search and original invoice. */
export function buildCreditNoteListWhere(
  tenantId: string,
  siteId: string,
  query: Pick<CreditNoteCursorQuery, 'search' | 'originalInvoiceId' | 'status'>,
): Prisma.CreditNoteWhereInput {
  const search = query.search?.trim();
  return {
    tenant_id: tenantId,
    site_id: siteId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.originalInvoiceId
      ? { original_invoice_id: query.originalInvoiceId }
      : {}),
    ...(search
      ? {
          OR: [
            { credit_number: { contains: search, mode: 'insensitive' } },
            { reason: { contains: search, mode: 'insensitive' } },
            originalInvoiceSearchWhere(tenantId, search),
          ],
        }
      : {}),
  };
}
