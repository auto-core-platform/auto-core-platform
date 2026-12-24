import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'

/** Statuses of the status quick filter; any other `filter_status` value is ignored. */
export const CREDIT_NOTE_STATUS_FILTERS = ['DRAFT', 'FINALIZED', 'REVERSED', 'VOID'] as const

export function creditNoteStatusFilter(query: Pick<DataTableQueryParams, 'filters'>): string | undefined {
  const value = query.filters.find((filter) => filter.field === 'status')?.value
  return CREDIT_NOTE_STATUS_FILTERS.find((status) => status === value)
}
