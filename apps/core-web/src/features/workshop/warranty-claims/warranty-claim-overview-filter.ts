import type { WarrantyClaimStatus } from '@/api/types'

const STATUSES: readonly WarrantyClaimStatus[] = ['DRAFT', 'SUBMITTED_EXTERNALLY', 'APPROVED', 'REJECTED', 'CLOSED']

/** "Open" is every claim that is not closed; it is the default and stays out of the URL. */
export type OverviewFilter = 'open' | 'all' | WarrantyClaimStatus

export const OVERVIEW_FILTERS: readonly OverviewFilter[] = ['open', ...STATUSES, 'all']

export function parseOverviewFilter(value: string | null): OverviewFilter {
  return OVERVIEW_FILTERS.find((filter) => filter === value) ?? 'open'
}

export function overviewFilterStatuses(filter: OverviewFilter): readonly WarrantyClaimStatus[] {
  if (filter === 'all') return []
  if (filter === 'open') return STATUSES.filter((status) => status !== 'CLOSED')
  return [filter]
}
