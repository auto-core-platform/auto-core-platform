import type { Prisma } from '@prisma/client';
import { openItemCustomerName } from './legacy-open-item.view.js';

export const LEGACY_OPEN_ITEM_SORT_FIELDS = [
  'customer',
  'dueDate',
  'remaining',
] as const;
export const LEGACY_OPEN_ITEM_SORT_DIRECTIONS = ['asc', 'desc'] as const;

export type LegacyOpenItemSortField =
  (typeof LEGACY_OPEN_ITEM_SORT_FIELDS)[number];
export type LegacyOpenItemSortDirection =
  (typeof LEGACY_OPEN_ITEM_SORT_DIRECTIONS)[number];

/** Order without a chosen column (NULLS LAST for due_date on PostgreSQL ascending). */
export const DEFAULT_ORDER_BY: Prisma.LegacyDocumentOrderByWithRelationInput[] =
  [{ due_date: 'asc' }, { doc_no: 'asc' }, { id: 'asc' }];

export function remainingOrderBy(
  direction: LegacyOpenItemSortDirection,
): Prisma.LegacyDocumentOrderByWithRelationInput[] {
  return [
    { remaining_amount: { sort: direction, nulls: 'last' } },
    { doc_no: 'asc' },
    { id: 'asc' },
  ];
}

export const SORT_KEY_SELECT = {
  id: true,
  doc_no: true,
  due_date: true,
  instalment_due_date: true,
  customer: {
    select: {
      id: true,
      company_name: true,
      first_name: true,
      last_name: true,
    },
  },
} satisfies Prisma.LegacyDocumentSelect;

export type LegacyOpenItemSortKey = Prisma.LegacyDocumentGetPayload<{
  select: typeof SORT_KEY_SELECT;
}>;

const collator = new Intl.Collator('de');

/**
 * Sort values the database cannot order by: the deciding due date (earliest open instalment, else
 * due date) and the customer name as shown.
 */
function sortValue(
  row: LegacyOpenItemSortKey,
  field: 'customer' | 'dueDate',
): string {
  if (field === 'customer') {
    return openItemCustomerName(row);
  }
  return (row.instalment_due_date ?? row.due_date)?.toISOString() ?? '';
}

/** Ids in sort order; rows without a value come last in both directions. */
export function sortedOpenItemIds(
  rows: LegacyOpenItemSortKey[],
  field: 'customer' | 'dueDate',
  direction: LegacyOpenItemSortDirection,
): string[] {
  const sign = direction === 'asc' ? 1 : -1;
  return rows
    .map((row) => ({ row, value: sortValue(row, field) }))
    .sort(
      (a, b) =>
        Number(!a.value) - Number(!b.value) ||
        sign * collator.compare(a.value, b.value) ||
        a.row.doc_no.localeCompare(b.row.doc_no) ||
        a.row.id.localeCompare(b.row.id),
    )
    .map(({ row }) => row.id);
}
