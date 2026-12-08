import type { AttendanceEvent, LeaveRequest } from '@/api/hr'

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
  autoClosed: boolean
}

const MINUTE_MS = 60_000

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

function sumSegments(events: readonly AttendanceEvent[], endMs: number | null) {
  let workedMs = 0
  let pauseMs = 0
  let segmentStart: number | null = null
  let segmentType: AttendanceEvent['type'] | null = null

  const close = (until: number) => {
    if (segmentStart === null || segmentType === null) return
    const length = Math.max(0, until - segmentStart)
    if (segmentType === 'CLOCK_IN') workedMs += length
    if (segmentType === 'PAUSE') pauseMs += length
  }

  for (const event of events) {
    const at = new Date(event.occurredAt).getTime()
    close(at)
    segmentStart = at
    segmentType = event.type
  }
  // An open segment only counts while the day is still running.
  if (endMs !== null) close(endMs)

  return {
    workedMinutes: Math.floor(workedMs / MINUTE_MS),
    pauseMinutes: Math.floor(pauseMs / MINUTE_MS),
  }
}

type BuildRowInput = {
  employee: { id: string; name: string }
  events: readonly AttendanceEvent[]
  onLeave: boolean
  /** Current time while the shown day is today, otherwise null (open segments are not counted). */
  nowMs: number | null
}

function buildRow({ employee, events, onLeave, nowMs }: BuildRowInput): TeamAttendanceRow {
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
    lastOut: [...effective].reverse().find((event) => event.type === 'CLOCK_OUT')?.occurredAt ?? null,
    ...sumSegments(effective, nowMs),
    onLeave,
    autoClosed: effective.some((event) => event.needsReview),
  }
}

export function buildTeamAttendanceRows(
  employees: readonly { id: string; name: string }[],
  events: readonly AttendanceEvent[],
  leave: readonly LeaveRequest[],
  day: string,
  nowMs: number | null,
): TeamAttendanceRow[] {
  return employees
    .map((employee) => buildRow({
      employee,
      events,
      onLeave: isOnLeaveOn(leave, employee.id, day),
      nowMs,
    }))
    .sort((left, right) => left.name.localeCompare(right.name))
}

export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return `${hours}:${String(rest).padStart(2, '0')}`
}
