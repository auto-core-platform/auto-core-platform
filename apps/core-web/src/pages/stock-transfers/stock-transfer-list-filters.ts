import type { ColumnFiltersState } from '@tanstack/react-table'

import type { StockTransfer } from '@/api/stock-transfers'
import { parseStatusFilterValues } from '@/components/data-table/data-table-status-filter-chips'
import { splitFilterValue } from '@/components/data-table/data-table-column-meta'
import { hasOutstanding, missingQty, receiptProgress, returningQty } from './stock-transfer-progress'
import { stockTransferMatchesSearch } from './stock-transfer-search'
import type { DataTableQueryParams, FilterParam } from '@/hooks/useDataTableQuery'

export const OPEN_TRANSFER_STATUSES = ['REQUESTED', 'APPROVED', 'SHIPPED'] as const
export const SINGLE_TRANSFER_STATUSES = [...OPEN_TRANSFER_STATUSES, 'COMPLETED', 'REJECTED', 'CANCELLED'] as const

/** `filter_status=ALL` is the explicit "show everything"; without a status in the URL the open statuses apply. */
export const ALL_STATUSES = 'ALL'
/** `filter_todo=1`: only transfers with a step for the active site. */
export const TODO_FILTER_ID = 'todo'
const RECEIPT_FILTER_ID = 'receiptProgress'

export function effectiveTransferStatuses(statusFilter: string | undefined): string[] | null {
  const values = parseStatusFilterValues(statusFilter)
  if (values.includes(ALL_STATUSES)) return null
  return values.length > 0 ? values : [...OPEN_TRANSFER_STATUSES]
}

/**
 * Release, ship and settle what comes back for the source site, receive for the destination site. A return to accept
 * (AUT-3543) and a "not arrived" clarification (AUT-3542) are steps of the source site.
 */
export function hasStepForSite(
  transfer: Pick<StockTransfer, 'status' | 'fromSiteId' | 'toSiteId'> & { lines?: StockTransfer['lines'] },
  siteId: string | null,
) {
  if (!siteId) return false
  if (transfer.status === 'REQUESTED' || transfer.status === 'APPROVED') return transfer.fromSiteId === siteId
  if (transfer.status !== 'SHIPPED') return false
  const sourceWaiting =
    transfer.fromSiteId === siteId &&
    Boolean(transfer.lines?.some((line) => returningQty(line) > 0 || missingQty(line) > 0))
  const receiveWaiting = transfer.toSiteId === siteId && hasOutstanding({ lines: transfer.lines ?? [] })
  return receiveWaiting || sourceWaiting
}

export function isTodoFilterActive(filters: readonly Pick<FilterParam, 'field' | 'value'>[]) {
  return filters.some((filter) => filter.field === TODO_FILTER_ID && filter.value === '1')
}

/**
 * The status value the list and its chips act on. A receipt filter ("Abgeschlossen mit Differenz") targets completed
 * transfers, so without an explicit status it lifts the default open-only view to all statuses.
 */
export function listStatusFilterValue(filters: readonly { id: string; value: unknown }[]): string | undefined {
  const explicit = filters.find((filter) => filter.id === 'status')?.value
  if (explicit) return String(explicit)
  return filters.some((filter) => filter.id === RECEIPT_FILTER_ID) ? ALL_STATUSES : undefined
}

export function filterTransfersByStatusAndTodo(
  rows: StockTransfer[],
  filters: readonly Pick<FilterParam, 'field' | 'value'>[],
  activeSiteId: string | null,
): StockTransfer[] {
  const statuses = effectiveTransferStatuses(listStatusFilterValue(filters.map((filter) => ({ id: filter.field, value: filter.value }))))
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
  const shown = effectiveTransferStatuses(listStatusFilterValue(previous)) ?? []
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
  if (field === RECEIPT_FILTER_ID) return receiptProgress(row) ?? ''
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
