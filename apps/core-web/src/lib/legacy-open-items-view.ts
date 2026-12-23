import type { components } from '@/api/generated/openapi'

export type LegacyOpenItemAgeBucket = components['schemas']['LegacyOpenItemAgeGroupDto']['bucket']

export type LegacyOpenItemSortField = 'customer' | 'dueDate' | 'remaining'
export type LegacyOpenItemSort = { field: LegacyOpenItemSortField; direction: 'asc' | 'desc' }

/** The choices offered on phone and tablet, where the table header is not shown. */
export const LEGACY_OPEN_ITEM_SORT_CHOICES = {
  dueDateAsc: { field: 'dueDate', direction: 'asc' },
  dueDateDesc: { field: 'dueDate', direction: 'desc' },
  remainingDesc: { field: 'remaining', direction: 'desc' },
  remainingAsc: { field: 'remaining', direction: 'asc' },
  customerAsc: { field: 'customer', direction: 'asc' },
  customerDesc: { field: 'customer', direction: 'desc' },
} as const satisfies Record<string, LegacyOpenItemSort>

export type LegacyOpenItemSortChoice = keyof typeof LEGACY_OPEN_ITEM_SORT_CHOICES

const BUCKETS: readonly LegacyOpenItemAgeBucket[] = ['DAYS_1_30', 'DAYS_31_60', 'DAYS_61_90', 'DAYS_91_PLUS']

/** Sort from `?sort=…&dir=…`; a hand-edited value the API would refuse means the default order. */
export function parseLegacyOpenItemSort(params: URLSearchParams): LegacyOpenItemSort | undefined {
  const field = params.get('sort')
  if (field !== 'customer' && field !== 'dueDate' && field !== 'remaining') return undefined
  return { field, direction: params.get('dir') === 'desc' ? 'desc' : 'asc' }
}

export function parseLegacyOpenItemBucket(params: URLSearchParams): LegacyOpenItemAgeBucket | undefined {
  return BUCKETS.find((bucket) => bucket === params.get('bucket'))
}

/** A header click: the other direction on the active column, else what a caller looks for first (largest, oldest, A). */
export function nextLegacyOpenItemSort(
  current: LegacyOpenItemSort | undefined,
  field: LegacyOpenItemSortField,
): LegacyOpenItemSort {
  if (current?.field === field) return { field, direction: current.direction === 'asc' ? 'desc' : 'asc' }
  return { field, direction: field === 'remaining' ? 'desc' : 'asc' }
}

export function legacyOpenItemSortChoice(sort: LegacyOpenItemSort | undefined): LegacyOpenItemSortChoice | undefined {
  return (Object.keys(LEGACY_OPEN_ITEM_SORT_CHOICES) as LegacyOpenItemSortChoice[]).find(
    (key) =>
      LEGACY_OPEN_ITEM_SORT_CHOICES[key].field === sort?.field &&
      LEGACY_OPEN_ITEM_SORT_CHOICES[key].direction === sort.direction,
  )
}
