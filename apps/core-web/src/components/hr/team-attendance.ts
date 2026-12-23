import type { AttendanceDayTotals, AttendanceEvent, LeaveRequest } from '@/api/hr'

import { findShiftReviews, type ShiftReview } from './shift-review'

export type TeamAttendanceStatus =
  | 'CLOCKED_IN'
  | 'PAUSED'
  | 'AT_DOCTOR'
  | 'CLOCKED_OUT'
  | 'ON_LEAVE'
  | 'NOT_PUNCHED'

export type TeamAttendanceFilter = 'all' | 'present' | 'absent'

export type TeamAttendanceRow = {
  employeeId: string
  name: string
  status: TeamAttendanceStatus
  /** ISO timestamp of the first clock-in of the day. */
  firstIn: string | null
  /** ISO timestamp of the last clock-out of the day. */
  lastOut: string | null
  workedMinutes: number
  pauseMinutes: number
  onLeave: boolean
  /** Shift of the day to check; an auto-closed one wins over a long one. */
  review: ShiftReview | undefined
}

const STATUS_AFTER: Record<AttendanceEvent['type'], TeamAttendanceStatus> = {
  CLOCK_IN: 'CLOCKED_IN',
  PAUSE: 'PAUSED',
  DOCTOR: 'AT_DOCTOR',
  CLOCK_OUT: 'CLOCKED_OUT',
}

export function isPresent(status: TeamAttendanceStatus): boolean {
  return status === 'CLOCKED_IN' || status === 'PAUSED'
}

export function matchesFilter(row: TeamAttendanceRow, filter: TeamAttendanceFilter): boolean {
  if (filter === 'all') return true
  return filter === 'present' ? isPresent(row.status) : !isPresent(row.status)
}

export function isOnLeaveOn(leave: readonly LeaveRequest[], employeeId: string, day: string): boolean {
  return leave.some(
    (request) =>
      request.employeeId === employeeId
      && request.status === 'BOOKED'
      && request.startOn <= day
      && day <= request.endOn,
  )
}

const NO_TOTAL = { workMinutes: 0, pauseMinutes: 0 }

type BuildRowInput = {
  employee: { id: string; name: string }
  events: readonly AttendanceEvent[]
  onLeave: boolean
  /** Server day totals of this employee for the shown day (one rule for every view). */
  total: { workMinutes: number; pauseMinutes: number }
}

function pickReview(reviews: readonly ShiftReview[]): ShiftReview | undefined {
  return reviews.find((review) => review.reason === 'AUTO') ?? reviews[0]
}

function buildRow({ employee, events, onLeave, total }: BuildRowInput): TeamAttendanceRow {
  const effective = events
    .filter((event) => event.employeeId === employee.id && !event.voided)
    .sort((left, right) => new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime())
  const last = effective.at(-1)
  const fallback: TeamAttendanceStatus = onLeave ? 'ON_LEAVE' : 'NOT_PUNCHED'

  return {
    employeeId: employee.id,
    name: employee.name,
    status: last ? STATUS_AFTER[last.type] : fallback,
    firstIn: effective.find((event) => event.type === 'CLOCK_IN')?.occurredAt ?? null,
    lastOut: last?.type === 'CLOCK_OUT' ? last.occurredAt : null,
    workedMinutes: total.workMinutes,
    pauseMinutes: total.pauseMinutes,
    onLeave,
    review: pickReview(findShiftReviews(effective)),
  }
}

export function buildTeamAttendanceRows(
  employees: readonly { id: string; name: string }[],
  events: readonly AttendanceEvent[],
  leave: readonly LeaveRequest[],
  day: string,
  totals: readonly AttendanceDayTotals[],
): TeamAttendanceRow[] {
  return employees
    .map((employee) => buildRow({
      employee,
      events,
      onLeave: isOnLeaveOn(leave, employee.id, day),
      total: totals.find((total) => total.employeeId === employee.id && total.day === day) ?? NO_TOTAL,
    }))
    .sort((left, right) => left.name.localeCompare(right.name))
}

export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return `${hours}:${String(rest).padStart(2, '0')}`
}
