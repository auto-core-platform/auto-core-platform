import type { Prisma } from '@prisma/client';

/** Columns the offset tyre-set list can sort by (whitelist; `updatedAt` is the default order). */
export const TYRE_SET_LIST_SORT_FIELDS = [
  'updatedAt',
  'label',
  'number',
  'customerName',
  'vehiclePlate',
  'season',
  'status',
  'binLabel',
  'plannedSwapOn',
] as const;

export type TyreSetListSortField = (typeof TYRE_SET_LIST_SORT_FIELDS)[number];
export type TyreSetListSortDirection = 'asc' | 'desc';

type Order = Prisma.TyreSetOrderByWithRelationInput;

function nullsLast(direction: TyreSetListSortDirection) {
  return { sort: direction, nulls: 'last' as const };
}

function orderForField(
  field: TyreSetListSortField,
  dir: TyreSetListSortDirection,
): Order[] {
  switch (field) {
    case 'label':
      return [{ label: dir }];
    case 'number':
      return [{ number: dir }];
    case 'customerName':
      return [
        { customer: { last_name: dir } },
        { customer: { first_name: dir } },
      ];
    case 'vehiclePlate':
      return [{ vehicle: { plate: dir } }];
    case 'season':
      return [{ season: dir }];
    case 'status':
      return [{ status: dir }];
    case 'binLabel':
      // Pick-up order: rack first, then bin.
      return [{ location: { code: dir } }, { bin_label: nullsLast(dir) }];
    case 'plannedSwapOn':
      return [{ planned_swap_on: nullsLast(dir) }];
    default:
      return [{ updatedAt: dir }];
  }
}

/** Deterministic Prisma order for the list; unknown fields fall back to last changed first. */
export function buildTyreSetListOrderBy(
  sortField?: string,
  sortDirection?: TyreSetListSortDirection,
): Order[] {
  const field = (TYRE_SET_LIST_SORT_FIELDS as readonly string[]).includes(
    sortField ?? '',
  )
    ? (sortField as TyreSetListSortField)
    : 'updatedAt';
  const dir = sortDirection ?? (field === 'updatedAt' ? 'desc' : 'asc');
  return [...orderForField(field, dir), { id: dir }];
}
