import { useMemo } from 'react'
import type { ColumnFiltersState, PaginationState, SortingState } from '@tanstack/react-table'

import { useTranslation } from 'react-i18next'

import type { LeaveRequest } from '@/api/hr'
import { formatIsoDateOnly } from '@/lib/format'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'

/** Searches the displayed values: de-AT dates, translated status and note (not ISO dates, enum values or minutes). */
export function matchesLeaveSearch(row: LeaveRequest, term: string): boolean {
  if (!term) return true
  const normalizedTerm = term.trim().toLowerCase()
  return [
    formatIsoDateOnly(row.startOn),
    formatIsoDateOnly(row.endOn),
    formatStatusLabel(row.status),
    row.note ?? '',
  ].some((value) => value.toLowerCase().includes(normalizedTerm))
}

export function sortLeaveRows(rows: LeaveRequest[], field?: string, descending = false): LeaveRequest[] {
  if (!field) return rows
  const direction = descending ? -1 : 1

  return [...rows].sort((left, right) => {
    if (field === 'minutesCharged') return direction * ((left.minutesCharged ?? 0) - (right.minutesCharged ?? 0))
    if (field === 'status') return direction * formatStatusLabel(left.status).localeCompare(formatStatusLabel(right.status), 'de')
    if (field === 'note') return direction * (left.note ?? '').localeCompare(right.note ?? '')
    return direction * left.startOn.localeCompare(right.startOn)
  })
}

/** Own bookings of the page table: searched by the start-date column filter, sorted, then paged. */
export function useOwnLeaveRows(
  bookings: LeaveRequest[] | undefined,
  columnFilters: ColumnFiltersState,
  sorting: SortingState,
  pagination: PaginationState,
) {
  const { i18n } = useTranslation('enums')
  const language = i18n.language
  const searchTerm = String(columnFilters.find((filter) => filter.id === 'startOn')?.value ?? '')
  const sorted = useMemo(
    () => {
      // `language` re-runs the search and sort when the UI language changes (labels are translated).
      void language
      return sortLeaveRows((bookings ?? []).filter((booking) => matchesLeaveSearch(booking, searchTerm)), sorting[0]?.id, sorting[0]?.desc)
    },
    [bookings, searchTerm, sorting, language],
  )
  const pageCount = Math.max(1, Math.ceil(sorted.length / pagination.pageSize))
  const pagedBookings = useMemo(
    () => sorted.slice(pagination.pageIndex * pagination.pageSize, (pagination.pageIndex + 1) * pagination.pageSize),
    [pagination.pageIndex, pagination.pageSize, sorted],
  )

  return { pagedBookings, pageCount }
}
