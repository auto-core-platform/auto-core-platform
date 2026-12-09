import type { ColumnFiltersState } from '@tanstack/react-table'

import type { StockTransfer } from '@/api/stock-transfers'
import { parseStatusFilterValues } from '@/components/data-table/data-table-status-filter-chips'
import { splitFilterValue } from '@/components/data-table/data-table-column-meta'
import { receiptProgress } from './stock-transfer-progress'
import { stockTransferMatchesSearch } from './stock-transfer-search'
import type { DataTableQueryParams, FilterParam } from '@/hooks/useDataTableQuery'

export const OPEN_TRANSFER_STATUSES = ['REQUESTED', 'APPROVED', 'SHIPPED'] as const
export const SINGLE_TRANSFER_STATUSES = [...OPEN_TRANSFER_STATUSES, 'COMPLETED', 'REJECTED', 'CANCELLED'] as const

/** `filter_status=ALL` is the explicit "show everything"; without a status in the URL the open statuses apply. */
export const ALL_STATUSES = 'ALL'
/** `filter_todo=1`: only transfers with a step for the active site. */
export const TODO_FILTER_ID = 'todo'

export function effectiveTransferStatuses(statusFilter: string | undefined): string[] | null {
  const values = parseStatusFilterValues(statusFilter)
  if (values.includes(ALL_STATUSES)) return null
  return values.length > 0 ? values : [...OPEN_TRANSFER_STATUSES]
}

/** Release/ship for the source site, receive for the destination site. */
export function hasStepForSite(transfer: Pick<StockTransfer, 'status' | 'fromSiteId' | 'toSiteId'>, siteId: string | null) {
  if (!siteId) return false
  if (transfer.status === 'REQUESTED' || transfer.status === 'APPROVED') return transfer.fromSiteId === siteId
  return transfer.status === 'SHIPPED' && transfer.toSiteId === siteId
}

export function isTodoFilterActive(filters: readonly Pick<FilterParam, 'field' | 'value'>[]) {
  return filters.some((filter) => filter.field === TODO_FILTER_ID && filter.value === '1')
}

export function filterTransfersByStatusAndTodo(
  rows: StockTransfer[],
  filters: readonly Pick<FilterParam, 'field' | 'value'>[],
  activeSiteId: string | null,
): StockTransfer[] {
  const explicitStatus = filters.find((filter) => filter.field === 'status')?.value
  // A receipt filter ("Abgeschlossen mit Differenz") targets completed transfers, so it lifts the default open-only view.
  const receiptFilter = filters.some((filter) => filter.field === 'receiptProgress')
  const statuses = receiptFilter && !explicitStatus ? null : effectiveTransferStatuses(explicitStatus)
  const todo = isTodoFilterActive(filters)
  return rows.filter((row) => {
    if (statuses && !statuses.includes(row.status)) return false
    return !todo || hasStepForSite(row, activeSiteId)
  })
}

function withStatus(previous: ColumnFiltersState, statuses: string[]): ColumnFiltersState {
  const others = previous.filter((filter) => filter.id !== 'status')
  return [...others, { id: 'status', value: statuses.length > 0 ? statuses.join(',') : ALL_STATUSES }]
}

/** Toggles one quick filter. Starts from the shown statuses (default open); an empty selection means all. */
export function toggleTransferStatuses(previous: ColumnFiltersState, statuses: readonly string[]): ColumnFiltersState {
  const shown = effectiveTransferStatuses(String(previous.find((filter) => filter.id === 'status')?.value ?? '')) ?? []
  const active = statuses.every((status) => shown.includes(status))
  const next = active
    ? shown.filter((status) => !statuses.includes(status))
    : [...shown, ...statuses.filter((status) => !shown.includes(status))]
  return withStatus(previous, next)
}

export function showAllTransferStatuses(previous: ColumnFiltersState): ColumnFiltersState {
  return withStatus(previous, [])
}

export function toggleTodoFilter(previous: ColumnFiltersState): ColumnFiltersState {
  const others = previous.filter((filter) => filter.id !== TODO_FILTER_ID)
  return others.length === previous.length ? [...others, { id: TODO_FILTER_ID, value: '1' }] : others
}

/** Column value a filter compares against; the receipt progress is derived from the lines. */
function filterValue(row: StockTransfer, field: string): string {
  if (field === 'receiptProgress') return receiptProgress(row) ?? ''
  return String((row as Record<string, unknown>)[field] ?? '')
}

/** Status/todo filters, other column filters (exact match), list search and sort of the client-side list. */
export function filterAndSortTransfers(
  data: StockTransfer[],
  params: Pick<DataTableQueryParams, 'filters' | 'search' | 'sortField' | 'sortDirection'>,
  activeSiteId: string | null,
): StockTransfer[] {
  const search = params.search?.trim().toLowerCase()
  const columnFilters = params.filters.filter((filter) => filter.field !== 'status' && filter.field !== TODO_FILTER_ID)
  const rows = filterTransfersByStatusAndTodo(data, params.filters, activeSiteId)
    .filter((row) => columnFilters.every((filter) => splitFilterValue(filter.value).includes(filterValue(row, filter.field))))
    .filter((row) => !search || stockTransferMatchesSearch(row, search))
  const field = params.sortField
  if (!field) return rows
  const direction = params.sortDirection === 'desc' ? -1 : 1
  const text = (row: StockTransfer) => String((row as Record<string, unknown>)[field] ?? '')
  return rows.sort((left, right) => text(left).localeCompare(text(right)) * direction)
}
