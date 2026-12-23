import type { AttendanceDayTotals, AttendanceEvent } from '@/api/hr'
import type { AttendanceEmployeeHints } from '@/api/hr-attendance-rules'
import { formatLocalDateInZone, formatTimeInZone } from '@/lib/format'

export type MonthDay = {
  day: string
  workMinutes: number
  pauseMinutes: number
  doctorMinutes: number
  firstIn: string | null
  lastOut: string | null
  incomplete: boolean
  breakMissing: boolean
  /** Break and limit from the tenant's working time limits (AUT-3010); unset = the server's 30 min rule. */
  shortBreak?: { actualMinutes: number; limitMinutes: number }
}

export type MonthEmployeeRow = {
  employeeId: string
  name: string
  workMinutes: number
  pauseMinutes: number
  doctorMinutes: number
  workDays: number
  incompleteDays: number
  /** Days (YYYY-MM-DD) whose break was too short. */
  shortBreakDays: string[]
  autoClosedCount: number
  correctionCount: number
  days: MonthDay[]
}

const byTime = (a: AttendanceEvent, b: AttendanceEvent) =>
  new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime()

const NO_MINUTES = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, incomplete: false, breakMissing: false }

/** Minutes come from the server day totals (one rule for every view); the UI only adds times and review flags from the events. */
function summarizeDay(day: string, events: AttendanceEvent[], timezone: string, total: AttendanceDayTotals | undefined): MonthDay {
  const sorted = [...events].sort(byTime)
  const first = sorted.find((event) => event.type === 'CLOCK_IN')
  const last = sorted[sorted.length - 1]
  const lastOut = last?.type === 'CLOCK_OUT' ? last : undefined
  const { workMinutes, pauseMinutes, doctorMinutes, incomplete, breakMissing } = total ?? NO_MINUTES
  return {
    day,
    workMinutes,
    pauseMinutes,
    doctorMinutes,
    firstIn: first ? formatTimeInZone(first.occurredAt, timezone) : null,
    lastOut: lastOut ? formatTimeInZone(lastOut.occurredAt, timezone) : null,
    incomplete: incomplete || sorted.some((event) => event.needsReview),
    breakMissing,
  }
}

function groupByDay(events: AttendanceEvent[], timezone: string) {
  const days = new Map<string, AttendanceEvent[]>()
  for (const event of events) {
    const day = formatLocalDateInZone(new Date(event.occurredAt), timezone)
    days.set(day, [...(days.get(day) ?? []), event])
  }
  return days
}

/** One row per employee with day detail and month totals; voided events are ignored, employees without events still get a row. */
export function buildMonthRows(
  events: readonly AttendanceEvent[],
  employees: ReadonlyMap<string, string>,
  timezone: string,
  totals: readonly AttendanceDayTotals[],
  names: { known?: ReadonlyMap<string, string>; unknown?: string } = {},
): MonthEmployeeRow[] {
  const effective = events.filter((event) => !event.voided)
  const roster = new Map(employees)
  for (const { employeeId } of [...effective, ...totals]) {
    if (!roster.has(employeeId)) roster.set(employeeId, names.known?.get(employeeId) ?? names.unknown ?? employeeId)
  }
  return [...roster.entries()]
    .map(([employeeId, name]) => {
      const own = effective.filter((event) => event.employeeId === employeeId)
      const ownTotals = new Map(totals.filter((total) => total.employeeId === employeeId).map((total) => [total.day, total]))
      const byDay = groupByDay(own, timezone)
      const days = [...new Set([...byDay.keys(), ...ownTotals.keys()])]
        .sort((left, right) => left.localeCompare(right))
        .map((day) => summarizeDay(day, byDay.get(day) ?? [], timezone, ownTotals.get(day)))
      return {
        employeeId,
        name,
        workMinutes: days.reduce((sum, d) => sum + d.workMinutes, 0),
        pauseMinutes: days.reduce((sum, d) => sum + d.pauseMinutes, 0),
        doctorMinutes: days.reduce((sum, d) => sum + d.doctorMinutes, 0),
        workDays: days.filter((d) => d.workMinutes > 0).length,
        incompleteDays: days.filter((d) => d.incomplete).length,
        shortBreakDays: days.filter((d) => d.breakMissing).map((d) => d.day),
        autoClosedCount: own.filter((event) => event.source === 'AUTO_SHIFT_CLOSE').length,
        correctionCount: own.filter((event) => event.correctsEventId).length,
        days,
      }
    })
    .sort((left, right) => left.name.localeCompare(right.name))
}

/** Minutes as `h:mm` for tables and CSV (payroll reads 9:10, not 9,17). */
export function formatHoursMinutes(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

type MonthCsvLabels = {
  header: readonly string[]
  total: string
  incomplete: string
  shortBreak: (pause: string, limit: string) => string
}

/** The server's fixed break rule behind `breakMissing` (AUT-3009). */
export const DEFAULT_BREAK_MINUTES = 30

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

function shortBreakNote(day: MonthDay, labels: MonthCsvLabels): string {
  if (!day.breakMissing) return ''
  const { actualMinutes, limitMinutes } = day.shortBreak ?? { actualMinutes: day.pauseMinutes, limitMinutes: DEFAULT_BREAK_MINUTES }
  return labels.shortBreak(formatHoursMinutes(actualMinutes), formatHoursMinutes(limitMinutes))
}

function buildDayCsvRow(name: string, day: MonthDay, labels: MonthCsvLabels): string[] {
  return [
    name,
    day.day,
    day.firstIn ?? '',
    day.lastOut ?? '',
    formatHoursMinutes(day.workMinutes),
    formatHoursMinutes(day.pauseMinutes),
    formatHoursMinutes(day.doctorMinutes),
    day.incomplete ? labels.incomplete : '',
    shortBreakNote(day, labels),
  ]
}

/** CSV rows: header, then per employee every day with times and a closing total row. */
export function buildMonthCsvRows(rows: readonly MonthEmployeeRow[], labels: MonthCsvLabels): string[][] {
  const out: string[][] = [[...labels.header]]
  for (const row of rows) {
    out.push(...row.days.map((day) => buildDayCsvRow(row.name, day, labels)))
    out.push([
      row.name,
      labels.total,
      '',
      '',
      formatHoursMinutes(row.workMinutes),
      formatHoursMinutes(row.pauseMinutes),
      formatHoursMinutes(row.doctorMinutes),
      row.incompleteDays > 0 ? String(row.incompleteDays) : '',
      row.shortBreakDays.length > 0 ? String(row.shortBreakDays.length) : '',
    ])
  }
  return out
}

/** `anwesenheit_monat_2026-11.csv` */
export function getMonthCsvFileName(month: string): string {
  return `anwesenheit_monat_${month}.csv`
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
