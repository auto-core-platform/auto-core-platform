import type { AttendanceEvent } from '@/api/hr'

type Names = ReadonlyMap<string, string>

/**
 * Staff of one day: everyone active, plus former employees who have a (not voided) entry that day or are selected.
 * Former employees are marked with `inactiveSuffix`.
 */
export function buildDayStaff(
  names: Names,
  inactiveIds: ReadonlySet<string>,
  events: readonly AttendanceEvent[],
  selectedEmployeeId: string,
  inactiveSuffix: string,
): Map<string, string> {
  const withEntry = new Set(events.filter((event) => !event.voided).map((event) => event.employeeId))
  const staff = new Map<string, string>()
  for (const [id, name] of names) {
    if (!inactiveIds.has(id)) staff.set(id, name)
    else if (id === selectedEmployeeId || withEntry.has(id)) staff.set(id, `${name} (${inactiveSuffix})`)
  }
  return staff
}

/** Active staff only; the month overview adds former employees from their entries itself. */
export function buildActiveStaff(names: Names, inactiveIds: ReadonlySet<string>): Map<string, string> {
  return new Map([...names].filter(([id]) => !inactiveIds.has(id)))
}
