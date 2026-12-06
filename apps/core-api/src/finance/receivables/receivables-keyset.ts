import { Prisma } from '@prisma/client';
import type { OpenBalance } from './receivables-items.js';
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

type ReceivablesSortField = 'dueDate' | 'daysOverdue' | 'outstanding';
export type SortDirection = 'asc' | 'desc';

export type ReceivablesSort = {
  field: ReceivablesSortField;
  direction: SortDirection;
};

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT_PATTERN = /^-?\d+(\.\d+)?$/;

/** "Days overdue" sorts on the due day: most overdue first means earliest due day first. */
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

/** Direction on the physical sort value (`dueDay` or `outstanding`). */
export function physicalDirection(sort: ReceivablesSort): SortDirection {
  if (sort.field !== 'daysOverdue') return sort.direction;
  return sort.direction === 'desc' ? 'asc' : 'desc';
}

/** Keyset position: the physical sort value plus the id as tie-breaker. */
export type KeysetPosition = { value: string; id: string };

export function itemSortValue(
  sort: ReceivablesSort,
  item: OpenBalance,
): string {
  return sort.field === 'outstanding'
    ? item.outstanding.toFixed(2)
    : item.dueDay;
}

const compareText = (left: string, right: string): number =>
  left === right ? 0 : left < right ? -1 : 1;

/** Compares two keyset positions; amounts compare as decimals, days as `YYYY-MM-DD` strings. */
export function compareKeyset(
  kind: 'date' | 'amount',
  left: KeysetPosition,
  right: KeysetPosition,
): number {
  const byValue =
    kind === 'amount'
      ? new Prisma.Decimal(left.value).cmp(right.value)
      : compareText(left.value, right.value);
  return byValue !== 0 ? byValue : compareText(left.id, right.id);
}

/** Sorted rows strictly after the cursor position, at most `take` of them. */
export function keysetPage<T>(
  rows: readonly T[],
  position: (row: T) => KeysetPosition,
  kind: 'date' | 'amount',
  direction: SortDirection,
  after: KeysetPosition | null,
  take: number,
): T[] {
  const sign = direction === 'asc' ? 1 : -1;
  const sorted = [...rows].sort(
    (a, b) => sign * compareKeyset(kind, position(a), position(b)),
  );
  const start = after
    ? sorted.filter(
        (row) => sign * compareKeyset(kind, position(row), after) > 0,
      )
    : sorted;
  return start.slice(0, take);
}

export type CursorBinding = {
  endpoint: ListCursorEndpointId;
  tenantId: string;
  siteId: string;
  filterHashInput: Record<string, unknown>;
  sortField: string;
  direction: SortDirection;
};

/** Decoded cursor position bound to endpoint, tenant, site, filters and sort; null without cursor. */
export function decodeKeyset(
  cursor: string | undefined,
  binding: CursorBinding,
  kind: 'date' | 'amount',
): KeysetPosition | null {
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
  return { value, id: decoded.id };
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
