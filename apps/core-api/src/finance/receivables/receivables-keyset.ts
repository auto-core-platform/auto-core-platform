import { Prisma } from '@prisma/client';
import { listCursorSortUnsupportedException } from '../../common/list-cursor/index.js';
import {
  encodeListCursor,
  listCursorInvalidException,
  parseListCursorParam,
} from '../../common/list-cursor/list-cursor.codec.js';
import {
  UNSCOPED_LIST_CURSOR_VERSION,
  type ListCursorEndpointId,
} from '../../common/list-cursor/list-cursor.constants.js';
import { hashListFilterContext } from '../../common/list-cursor/list-cursor.filter-hash.js';

export type ReceivablesSortField = 'dueDate' | 'daysOverdue' | 'outstanding';
export type SortDirection = 'asc' | 'desc';

export type ReceivablesSort = {
  field: ReceivablesSortField;
  direction: SortDirection;
};

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT_PATTERN = /^-?\d+(\.\d+)?$/;

/** "Days overdue" sorts on `due_day` (indexable): most overdue first means earliest due day first. */
export function resolveReceivablesSort(
  field: string | undefined,
  direction: SortDirection | undefined,
): ReceivablesSort {
  const resolved = field ?? 'dueDate';
  if (
    resolved !== 'dueDate' &&
    resolved !== 'daysOverdue' &&
    resolved !== 'outstanding'
  ) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field: resolved,
    direction: direction ?? (resolved === 'dueDate' ? 'asc' : 'desc'),
  };
}

/** SQL direction of the physical sort column. */
export function sqlDirection(sort: ReceivablesSort): SortDirection {
  if (sort.field !== 'daysOverdue') return sort.direction;
  return sort.direction === 'desc' ? 'asc' : 'desc';
}

export function sortColumn(sort: ReceivablesSort): Prisma.Sql {
  return sort.field === 'outstanding'
    ? Prisma.sql`r.outstanding`
    : Prisma.sql`r.due_day`;
}

export function orderBySql(sort: ReceivablesSort): Prisma.Sql {
  const dir = Prisma.raw(sqlDirection(sort).toUpperCase());
  return Prisma.sql`${sortColumn(sort)} ${dir}, r.id ${dir}`;
}

export type CursorBinding = {
  endpoint: ListCursorEndpointId;
  tenantId: string;
  siteId: string;
  filterHashInput: Record<string, unknown>;
  sortField: string;
  direction: SortDirection;
};

/** Keyset condition `(value, id) > / < (cursor value, cursor id)` on the physical sort column; null without cursor. */
export function keysetConditionSql(
  cursor: string | undefined,
  binding: CursorBinding,
  column: Prisma.Sql,
  idColumn: Prisma.Sql,
  kind: 'date' | 'amount',
  sqlDir: SortDirection,
): Prisma.Sql | null {
  const decoded = parseListCursorParam(cursor, {
    endpoint: binding.endpoint,
    tenantId: binding.tenantId,
    siteId: binding.siteId,
    filterHash: hashListFilterContext(binding.filterHashInput),
    sortField: binding.sortField,
    sortDirection: binding.direction,
  });
  if (!decoded) return null;
  const value = decoded.sv;
  if (
    typeof value !== 'string' ||
    !(kind === 'date' ? DAY_PATTERN : AMOUNT_PATTERN).test(value)
  ) {
    throw listCursorInvalidException();
  }
  const cast = Prisma.raw(kind === 'date' ? 'date' : 'numeric');
  const op = Prisma.raw(sqlDir === 'asc' ? '>' : '<');
  return Prisma.sql`(${column}, ${idColumn}) ${op} (${value}::${cast}, ${decoded.id})`;
}

export function nextCursor(
  binding: CursorBinding,
  sortValue: string,
  id: string,
): string {
  return encodeListCursor({
    v: UNSCOPED_LIST_CURSOR_VERSION,
    ep: binding.endpoint,
    sort: binding.sortField,
    dir: binding.direction,
    fh: hashListFilterContext(binding.filterHashInput),
    tid: binding.tenantId,
    sid: binding.siteId,
    sv: sortValue,
    id,
  });
}
