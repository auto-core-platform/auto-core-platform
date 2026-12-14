import type { AttendanceEvent } from '@/api/hr'
import { formatLocalDateInZone, formatTimeInZone } from '@/lib/format'

export type MonthDay = {
  day: string
  workMinutes: number
  pauseMinutes: number
  doctorMinutes: number
  firstIn: string | null
  lastOut: string | null
  incomplete: boolean
}

export type MonthEmployeeRow = {
  employeeId: string
  name: string
  workMinutes: number
  pauseMinutes: number
  doctorMinutes: number
  workDays: number
  incompleteDays: number
  autoClosedCount: number
  correctionCount: number
  days: MonthDay[]
}

type Bucket = 'workMinutes' | 'pauseMinutes' | 'doctorMinutes'
const BUCKET_BY_TYPE: Partial<Record<AttendanceEvent['type'], Bucket>> = {
  CLOCK_IN: 'workMinutes',
  PAUSE: 'pauseMinutes',
  DOCTOR: 'doctorMinutes',
}

const byTime = (a: AttendanceEvent, b: AttendanceEvent) =>
  new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime()

/** Same rule as the server day summary: an interval lasts until the next event; an open one counts up to `now` only on today. */
function summarizeDay(day: string, events: AttendanceEvent[], timezone: string, today: string, now: Date): MonthDay {
  const sorted = [...events].sort(byTime)
  const totals: Record<Bucket, number> = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0 }
  sorted.forEach((event, index) => {
    const bucket = BUCKET_BY_TYPE[event.type]
    if (!bucket) return
    const start = new Date(event.occurredAt).getTime()
    const next = sorted[index + 1]
    if (next) totals[bucket] += new Date(next.occurredAt).getTime() - start
    else if (day === today) totals[bucket] += Math.max(0, now.getTime() - start)
  })
  const first = sorted.find((event) => event.type === 'CLOCK_IN')
  const last = sorted[sorted.length - 1]
  const lastOut = last?.type === 'CLOCK_OUT' ? last : undefined
  return {
    day,
    workMinutes: Math.floor(totals.workMinutes / 60000),
    pauseMinutes: Math.floor(totals.pauseMinutes / 60000),
    doctorMinutes: Math.floor(totals.doctorMinutes / 60000),
    firstIn: first ? formatTimeInZone(first.occurredAt, timezone) : null,
    lastOut: lastOut ? formatTimeInZone(lastOut.occurredAt, timezone) : null,
    incomplete: (day !== today && last?.type !== 'CLOCK_OUT') || sorted.some((event) => event.needsReview),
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
  today: string,
  now: Date = new Date(),
  names: { known?: ReadonlyMap<string, string>; unknown?: string } = {},
): MonthEmployeeRow[] {
  const effective = events.filter((event) => !event.voided)
  const roster = new Map(employees)
  for (const event of effective) {
    if (!roster.has(event.employeeId)) roster.set(event.employeeId, names.known?.get(event.employeeId) ?? names.unknown ?? event.employeeId)
  }
  return [...roster.entries()]
    .map(([employeeId, name]) => {
      const own = effective.filter((event) => event.employeeId === employeeId)
      const days = [...groupByDay(own, timezone).entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([day, dayEvents]) => summarizeDay(day, dayEvents, timezone, today, now))
      return {
        employeeId,
        name,
        workMinutes: days.reduce((sum, d) => sum + d.workMinutes, 0),
        pauseMinutes: days.reduce((sum, d) => sum + d.pauseMinutes, 0),
        doctorMinutes: days.reduce((sum, d) => sum + d.doctorMinutes, 0),
        workDays: days.filter((d) => d.workMinutes > 0).length,
        incompleteDays: days.filter((d) => d.incomplete).length,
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
}

/** CSV rows: header, then per employee every day with times and a closing total row. */
export function buildMonthCsvRows(rows: readonly MonthEmployeeRow[], labels: MonthCsvLabels): string[][] {
  const out: string[][] = [[...labels.header]]
  for (const row of rows) {
    for (const day of row.days) {
      out.push([
        row.name,
        day.day,
        day.firstIn ?? '',
        day.lastOut ?? '',
        formatHoursMinutes(day.workMinutes),
        formatHoursMinutes(day.pauseMinutes),
        formatHoursMinutes(day.doctorMinutes),
        day.incomplete ? labels.incomplete : '',
      ])
    }
    out.push([
      row.name,
      labels.total,
      '',
      '',
      formatHoursMinutes(row.workMinutes),
      formatHoursMinutes(row.pauseMinutes),
      formatHoursMinutes(row.doctorMinutes),
      row.incompleteDays > 0 ? String(row.incompleteDays) : '',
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
