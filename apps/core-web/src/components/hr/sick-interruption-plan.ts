import type { LeaveRequest } from '@/api/hr'

/** Sick leave interrupts vacation only when it lasts longer than this many calendar days (Austrian three-day rule). */
const UNCREDITED_CALENDAR_DAYS = 3

export function creditByDefault(startOn: string, endOn: string): boolean {
  const days = (Date.parse(endOn) - Date.parse(startOn)) / 86_400_000 + 1
  return days > UNCREDITED_CALENDAR_DAYS
}

/**
 * The part of the sick days that falls into booked vacation, or null when there is none. Any other absence in the
 * range stays an ordinary overlap, which the booking itself reports.
 */
export function vacationUnderSickDays(
  leave: readonly LeaveRequest[],
  employeeId: string,
  startOn: string,
  endOn: string,
): { startOn: string; endOn: string } | null {
  const overlapping = leave.filter(
    (row) =>
      row.employeeId === employeeId &&
      (row.status === 'BOOKED' || row.status === 'REQUESTED') &&
      row.startOn <= endOn &&
      row.endOn >= startOn,
  )
  if (overlapping.length === 0) return null
  if (overlapping.some((row) => row.leaveType !== 'VACATION' || row.status !== 'BOOKED')) return null
  const first = overlapping.map((row) => row.startOn).sort()[0]
  const last = overlapping.map((row) => row.endOn).sort().at(-1) as string
  return { startOn: first > startOn ? first : startOn, endOn: last < endOn ? last : endOn }
}
