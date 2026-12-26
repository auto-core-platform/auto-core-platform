import type { AttendanceCalendarDay, AttendanceDayTotals, AttendanceEvent } from '@/api/hr'
import type { AttendanceEmployeeHints } from '@/api/hr-attendance-rules'
import { findShiftReviews } from '@/components/hr/shift-review'
import { formatLocalDateInZone, formatTimeInZone } from '@/lib/format'

export type MonthShift = {
  in: string | null
  out: string | null
  workMinutes: number
  pauseMinutes: number
  doctorMinutes: number
  running: boolean
}

export type MonthDay = {
  day: string
  /** The day has a punch or server totals; other days are only listed in the CSV or for an absence or a hint. */
  booked: boolean
  workMinutes: number
  pauseMinutes: number
  doctorMinutes: number
  shifts: MonthShift[]
  /** A shift of this day is still open: the day is marked and stays out of the month totals. */
  running: boolean
  incomplete: boolean
  nightMinutes: number
  absences: AttendanceCalendarDay['absences']
  holidayName: string | null
  expectedWork: boolean
  breakMissing: boolean
  /** Break and limit from the tenant's working time limits (AUT-3010); unset = the server's 30 min rule. */
  shortBreak?: { actualMinutes: number; limitMinutes: number }
}

export type MonthEmployeeRow = {
  employeeId: string
  name: string
  /** Home site name, empty without one; set by the month view (AUT-3027). */
  siteName?: string
  workMinutes: number
  pauseMinutes: number
  doctorMinutes: number
  workDays: number
  incompleteDays: number
  running: boolean
  /** Days (YYYY-MM-DD) whose break was too short. */
  shortBreakDays: string[]
  autoClosedCount: number
  correctionCount: number
  days: MonthDay[]
}

/** First and last day of a month (`YYYY-MM`). */
export function monthRange(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}

const NO_MINUTES = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, nightMinutes: 0, incomplete: false, breakMissing: false, shifts: [] }
const NO_CALENDAR = { absences: [], holidayName: null, expectedWork: false }

/** A shift cut at the end of the day ends at 24:00, so that out minus in still equals its minutes. */
function formatShiftEnd(endAt: string, day: string, timezone: string): string | null {
  return formatLocalDateInZone(new Date(endAt), timezone) > day ? '24:00' : formatTimeInZone(endAt, timezone)
}

/** Minutes and shifts come from the server day totals (one rule for every view); the UI only adds review flags from the events. */
function summarizeDay(
  day: string,
  events: AttendanceEvent[],
  timezone: string,
  total: AttendanceDayTotals | undefined,
  calendar: AttendanceCalendarDay | undefined,
  autoClosedIds: ReadonlySet<string>,
  booked: boolean,
): MonthDay {
  const { workMinutes, pauseMinutes, doctorMinutes, nightMinutes, incomplete, breakMissing, shifts = [] } = total ?? NO_MINUTES
  const { absences, holidayName, expectedWork } = calendar ?? NO_CALENDAR
  return {
    booked,
    nightMinutes,
    absences,
    holidayName,
    expectedWork,
    day,
    workMinutes,
    pauseMinutes,
    doctorMinutes,
    shifts: shifts.map((shift) => ({
      in: formatTimeInZone(shift.startAt, timezone),
      out: shift.endAt ? formatShiftEnd(shift.endAt, day, timezone) : null,
      workMinutes: shift.workMinutes,
      pauseMinutes: shift.pauseMinutes,
      doctorMinutes: shift.doctorMinutes,
      running: shift.running,
    })),
    running: shifts.some((shift) => shift.running),
    incomplete: incomplete || events.some((event) => autoClosedIds.has(event.id)),
    breakMissing,
  }
}

/** A long but complete shift is not incomplete; one the auto-close job ended is, until somebody checks it. */
function autoClosedReviewIds(events: readonly AttendanceEvent[]): Set<string> {
  return new Set(findShiftReviews(events).filter((review) => review.reason === 'AUTO').flatMap((review) => review.eventIds))
}

function groupByDay(events: AttendanceEvent[], timezone: string) {
  const days = new Map<string, AttendanceEvent[]>()
  for (const event of events) {
    const day = formatLocalDateInZone(new Date(event.occurredAt), timezone)
    days.set(day, [...(days.get(day) ?? []), event])
  }
  return days
}

type MonthRowOptions = {
  known?: ReadonlyMap<string, string>
  unknown?: string
  calendar?: readonly AttendanceCalendarDay[]
  /** Every calendar day of the month; without it only days with a record are listed. */
  monthDays?: readonly string[]
}

const byEmployeeDay = <T extends { employeeId: string; day: string }>(entries: readonly T[], employeeId: string) =>
  new Map(entries.filter((entry) => entry.employeeId === employeeId).map((entry) => [entry.day, entry]))

/**
 * One row per employee with day detail and month totals; voided events are ignored, employees without events still get
 * a row. A booked absence also adds a row, a holiday or a scheduled day alone does not.
 */
export function buildMonthRows(
  events: readonly AttendanceEvent[],
  employees: ReadonlyMap<string, string>,
  timezone: string,
  totals: readonly AttendanceDayTotals[],
  { known, unknown, calendar = [], monthDays = [] }: MonthRowOptions = {},
): MonthEmployeeRow[] {
  const effective = events.filter((event) => !event.voided)
  const roster = new Map(employees)
  const absent = calendar.filter((entry) => entry.absences.length > 0)
  for (const { employeeId } of [...effective, ...totals, ...absent]) {
    if (!roster.has(employeeId)) roster.set(employeeId, known?.get(employeeId) ?? unknown ?? employeeId)
  }
  return [...roster.entries()]
    .map(([employeeId, name]) => {
      const own = effective.filter((event) => event.employeeId === employeeId)
      const ownTotals = byEmployeeDay(totals, employeeId)
      const ownCalendar = byEmployeeDay(calendar, employeeId)
      const byDay = groupByDay(own, timezone)
      const autoClosedIds = autoClosedReviewIds(own)
      const days = [...new Set([...monthDays, ...byDay.keys(), ...ownTotals.keys()])]
        .sort((left, right) => left.localeCompare(right))
        .map((day) => summarizeDay(day, byDay.get(day) ?? [], timezone, ownTotals.get(day), ownCalendar.get(day), autoClosedIds, byDay.has(day) || ownTotals.has(day)))
      const closed = days.filter((d) => !d.running)
      return {
        employeeId,
        name,
        workMinutes: closed.reduce((sum, d) => sum + d.workMinutes, 0),
        pauseMinutes: closed.reduce((sum, d) => sum + d.pauseMinutes, 0),
        doctorMinutes: closed.reduce((sum, d) => sum + d.doctorMinutes, 0),
        workDays: closed.filter((d) => d.workMinutes > 0).length,
        incompleteDays: closed.filter((d) => d.incomplete).length,
        running: closed.length < days.length,
        shortBreakDays: days.filter((d) => d.breakMissing).map((d) => d.day),
        autoClosedCount: own.filter((event) => event.source === 'AUTO_SHIFT_CLOSE').length,
        correctionCount: own.filter((event) => event.correctsEventId).length,
        days,
      }
    })
    .sort((left, right) => left.name.localeCompare(right.name))
}

/** Order for clearing up a month: incomplete days first, each group by date. */
export function sortDaysForReview(days: readonly MonthDay[]): MonthDay[] {
  return [...days].sort((left, right) => Number(right.incomplete && !right.running) - Number(left.incomplete && !left.running) || left.day.localeCompare(right.day))
}

/** A day with a booking or a booked absence (a month without any has nothing to export). */
export function hasRecord(day: MonthDay): boolean {
  return day.shifts.length > 0 || day.workMinutes > 0 || day.doctorMinutes > 0 || day.absences.length > 0
}

/** Minutes as `h:mm` for tables and hints; the payroll CSVs use decimal hours. */
export function formatHoursMinutes(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

/**
 * The tenant's working time limits replace the fixed break rule for everyone the hints cover (AUT-3010), so the
 * month table, CSV and hint list agree. Rows without hints data keep the server's flags.
 */
export function withConfiguredShortBreaks(
  rows: readonly MonthEmployeeRow[],
  hints: readonly AttendanceEmployeeHints[] | undefined,
): MonthEmployeeRow[] {
  const byEmployee = new Map((hints ?? []).map((entry) => [entry.employeeId, entry.hints]))
  return rows.map((row) => {
    const own = byEmployee.get(row.employeeId)
    if (!own) return row
    const short = new Map(own.filter((hint) => hint.kind === 'BREAK').map((hint) => [hint.day, hint]))
    return {
      ...row,
      days: row.days.map((day) => ({ ...day, breakMissing: short.has(day.day), shortBreak: short.get(day.day) })),
      shortBreakDays: [...short.keys()].sort((a, b) => a.localeCompare(b)),
    }
  })
}

const SORT_VALUE: Record<string, (row: MonthEmployeeRow) => number | string> = {
  name: (row) => row.name,
  workMinutes: (row) => row.workMinutes,
  pauseMinutes: (row) => row.pauseMinutes,
  doctorMinutes: (row) => row.doctorMinutes,
  workDays: (row) => row.workDays,
  incompleteDays: (row) => row.incompleteDays,
  shortBreakDays: (row) => row.shortBreakDays.length,
  autoClosedCount: (row) => row.autoClosedCount,
  correctionCount: (row) => row.correctionCount,
}

/** Sorts by a column id on the numeric/raw values (not the formatted strings); unknown ids keep the order. */
export function sortMonthRows(rows: readonly MonthEmployeeRow[], field: string | undefined, direction: 'asc' | 'desc' | undefined): MonthEmployeeRow[] {
  const value = field ? SORT_VALUE[field] : undefined
  if (!value) return [...rows]
  const factor = direction === 'desc' ? -1 : 1
  return [...rows].sort((a, b) => {
    const left = value(a)
    const right = value(b)
    const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right))
    return factor * order
  })
}
