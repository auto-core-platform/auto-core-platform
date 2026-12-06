import { useMemo } from 'react'
import type { ColumnFiltersState, PaginationState, SortingState } from '@tanstack/react-table'

import type { LeaveRequest } from '@/api/hr'

export function getLeaveEmployeeName(row: LeaveRequest): string {
  return row.employee?.name ?? row.employeeId
}

function matchesLeaveSearch(row: LeaveRequest, term: string): boolean {
  if (!term) return true
  const normalizedTerm = term.trim().toLowerCase()
  return [
    row.startOn,
    row.endOn,
    row.status,
    row.note ?? '',
    getLeaveEmployeeName(row),
    String(row.minutesCharged),
  ].some((value) => value.toLowerCase().includes(normalizedTerm))
}

function sortLeaveRows(rows: LeaveRequest[], field?: string, descending = false): LeaveRequest[] {
  if (!field) return rows
  const direction = descending ? -1 : 1

  return [...rows].sort((left, right) => {
    if (field === 'minutesCharged') return direction * (left.minutesCharged - right.minutesCharged)
    if (field === 'status') return direction * left.status.localeCompare(right.status)
    if (field === 'employee') return direction * getLeaveEmployeeName(left).localeCompare(getLeaveEmployeeName(right))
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
  const searchTerm = String(columnFilters.find((filter) => filter.id === 'startOn')?.value ?? '')
  const sorted = useMemo(
    () => sortLeaveRows((bookings ?? []).filter((booking) => matchesLeaveSearch(booking, searchTerm)), sorting[0]?.id, sorting[0]?.desc),
    [bookings, searchTerm, sorting],
  )
  const pageCount = Math.max(1, Math.ceil(sorted.length / pagination.pageSize))
  const pagedBookings = useMemo(
    () => sorted.slice(pagination.pageIndex * pagination.pageSize, (pagination.pageIndex + 1) * pagination.pageSize),
    [pagination.pageIndex, pagination.pageSize, sorted],
  )

  return { pagedBookings, pageCount }
}
