import { Prisma } from '@prisma/client';
import type { CustomerLabel, OpenBalance } from './receivables-items.js';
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

const SORT_FIELDS = [
  'dueDate',
  'daysOverdue',
  'outstanding',
  'invoiceNumber',
  'customer',
] as const;
type ReceivablesSortField = (typeof SORT_FIELDS)[number];
/** How the sort values of a field compare. */
export type KeysetKind = 'date' | 'amount' | 'text';
export type SortDirection = 'asc' | 'desc';

export type ReceivablesSort = {
  field: ReceivablesSortField;
  direction: SortDirection;
};

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT_PATTERN = /^-?\d+(\.\d+)?$/;
/** Shape of a cursor's sort value; a name or number can be any text. */
const VALUE_PATTERNS = {
  date: DAY_PATTERN,
  amount: AMOUNT_PATTERN,
  text: /^[\s\S]*$/,
};

/** "Days overdue" sorts on the due day: most overdue first means earliest due day first. */
export function resolveReceivablesSort(
  field: string | undefined,
  direction: SortDirection | undefined,
): ReceivablesSort {
  const resolved = SORT_FIELDS.find((known) => known === (field ?? 'dueDate'));
  if (!resolved) {
    throw listCursorSortUnsupportedException();
  }
  const ascending = resolved === 'dueDate' || sortKind(resolved) === 'text';
  return {
    field: resolved,
    direction: direction ?? (ascending ? 'asc' : 'desc'),
  };
}

export function sortKind(field: ReceivablesSortField): KeysetKind {
  if (field === 'outstanding') return 'amount';
  return field === 'invoiceNumber' || field === 'customer' ? 'text' : 'date';
}

/** Direction on the physical sort value: "days overdue" runs against the due day. */
export function physicalDirection(sort: ReceivablesSort): SortDirection {
  if (sort.field !== 'daysOverdue') return sort.direction;
  return sort.direction === 'desc' ? 'asc' : 'desc';
}

/** Keyset position: the physical sort value plus the id as tie-breaker. */
export type KeysetPosition = { value: string; id: string };

export function itemSortValue(
  sort: ReceivablesSort,
  item: OpenBalance,
  customers?: ReadonlyMap<string, CustomerLabel>,
): string {
  if (sort.field === 'outstanding') return item.outstanding.toFixed(2);
  if (sort.field === 'invoiceNumber') return item.invoiceNumber ?? '';
  if (sort.field === 'customer') {
    return customers?.get(item.customerId)?.name ?? '';
  }
  return item.dueDay;
}

const compareText = (left: string, right: string): number =>
  left === right ? 0 : left < right ? -1 : 1;

/** German order: umlauts beside their base letter, digit runs by value (RE-9 before RE-10). */
const textCollator = new Intl.Collator('de-AT', { numeric: true });

const compareValue: Record<
  KeysetKind,
  (left: string, right: string) => number
> = {
  amount: (left, right) => new Prisma.Decimal(left).cmp(right),
  date: compareText,
  text: (left, right) => textCollator.compare(left, right),
};

/** Compares two keyset positions by their value, then by id. */
export function compareKeyset(
  kind: KeysetKind,
  left: KeysetPosition,
  right: KeysetPosition,
): number {
  const byValue = compareValue[kind](left.value, right.value);
  return byValue !== 0 ? byValue : compareText(left.id, right.id);
}

/** Sorted rows strictly after the cursor position, at most `take` of them. */
export function keysetPage<T>(
  rows: readonly T[],
  position: (row: T) => KeysetPosition,
  kind: KeysetKind,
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
  kind: KeysetKind,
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
  if (typeof value !== 'string' || !VALUE_PATTERNS[kind].test(value)) {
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
