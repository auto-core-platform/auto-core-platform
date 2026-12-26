import type { AttendanceCalendarDay } from '@/api/hr'
import { BOOKABLE_LEAVE_TYPES } from '@/components/hr/leave-type'
import { csvDecimal } from '@/lib/csv'
import { formatIsoDatePartsLocalized } from '@/lib/format'
import { formatHoursMinutes, type MonthDay, type MonthEmployeeRow, type MonthShift } from './month-attendance'

type AbsenceType = AttendanceCalendarDay['absences'][number]['type']

export type MonthExportLabels = {
  locale: string
  absenceType: (type: AbsenceType) => string
  absenceAndWork: (types: string) => string
  holidayWork: string
  noBooking: string
  incomplete: string
  running: string
  shortBreak: (pause: string, limit: string) => string
  yes: string
  no: string
}

/** The server's fixed break rule behind `breakMissing` (AUT-3009). */
const DEFAULT_BREAK_MINUTES = 30

/** The break note with the tenant's working time limit (AUT-3010); without hints data the fixed rule applies. */
function shortBreakText(day: MonthDay, labels: MonthExportLabels): string {
  const { actualMinutes, limitMinutes } = day.shortBreak ?? { actualMinutes: day.pauseMinutes, limitMinutes: DEFAULT_BREAK_MINUTES }
  return labels.shortBreak(formatHoursMinutes(actualMinutes), formatHoursMinutes(limitMinutes))
}

/** Minutes as decimal hours with a decimal comma (`9,17`), as payroll software calculates with them. */
export function decimalHours(minutes: number): string {
  return csvDecimal((minutes / 60).toFixed(2))
}

const utcDay = (day: string) => new Date(`${day}T12:00:00Z`)

export function weekdayName(day: string, locale: string): string {
  return formatIsoDatePartsLocalized(day, locale, { weekday: 'long' })
}

export function isSunday(day: string): boolean {
  return utcDay(day).getUTCDay() === 0
}

export function absenceTypeText(day: MonthDay, labels: Pick<MonthExportLabels, 'absenceType'>): string {
  return [...new Set(day.absences.map((absence) => labels.absenceType(absence.type)))].join(' + ')
}

/** Absence minutes of the day; null without an absence or without a work schedule to measure it. */
export function absenceMinutes(day: MonthDay): number | null {
  const known = day.absences.flatMap((absence) => (absence.minutes === null ? [] : [absence.minutes]))
  return known.length === 0 ? null : known.reduce((sum, minutes) => sum + minutes, 0)
}

const worked = (day: MonthDay) => day.workMinutes > 0 || day.shifts.length > 0

/** What payroll has to look at on this day. "No booking" only for past scheduled days. */
export function dayHints(day: MonthDay, today: string, labels: MonthExportLabels): string[] {
  const hints: string[] = []
  if (worked(day) && day.absences.length > 0) hints.push(labels.absenceAndWork(absenceTypeText(day, labels)))
  if (worked(day) && day.holidayName) hints.push(labels.holidayWork)
  const missing = day.expectedWork && day.absences.length === 0 && !worked(day) && day.doctorMinutes === 0
  if (missing && day.day < today) hints.push(labels.noBooking)
  if (day.incomplete) hints.push(labels.incomplete)
  if (day.breakMissing) hints.push(shortBreakText(day, labels))
  return hints
}

/**
 * The rows of one day: one per shift (AUT-3016), or one for a day without a shift. Figures of the whole day (absence
 * and night hours, hints) stand on the last row only, so a column sum never counts them twice. A running shift has no
 * final minutes: its cells stay empty, so two exports agree.
 */
function dayRows({ name, siteName = '' }: MonthEmployeeRow, day: MonthDay, today: string, labels: MonthExportLabels): string[][] {
  const shifts: Array<MonthShift | null> = day.shifts.length > 0 ? day.shifts : [null]
  const absence = absenceMinutes(day)
  return shifts.map((shift, index) => {
    const last = index === shifts.length - 1
    const { pauseMinutes, workMinutes } = shift ?? day
    const minutes = (value: number) => (shift?.running ? '' : decimalHours(value))
    const hints = [...(day.running ? [labels.running] : []), ...(last ? dayHints(day, today, labels) : [])]
    return [
      '', // Personnel number, empty until employees have one (AUT-3065).
      name,
      day.day,
      weekdayName(day.day, labels.locale),
      shift?.in ?? '',
      shift?.out ?? '',
      minutes(pauseMinutes),
      minutes(workMinutes),
      absenceTypeText(day, labels),
      last && absence !== null ? decimalHours(absence) : '',
      day.holidayName ?? '',
      isSunday(day.day) ? labels.yes : labels.no,
      last && !day.running ? decimalHours(day.nightMinutes) : '',
      hints.join(', '),
      siteName,
    ]
  })
}

/** One line per person, day and shift. */
export function buildMonthDayCsvRows(
  rows: readonly MonthEmployeeRow[],
  header: readonly string[],
  today: string,
  labels: MonthExportLabels,
): string[][] {
  return [[...header], ...rows.flatMap((row) => row.days.flatMap((day) => dayRows(row, day, today, labels)))]
}

const sumDays = (days: readonly MonthDay[], minutes: (day: MonthDay) => number) =>
  days.reduce((sum, day) => sum + minutes(day), 0)

const absenceOfType = (day: MonthDay, type: AbsenceType) =>
  day.absences.reduce((sum, absence) => sum + (absence.type === type ? (absence.minutes ?? 0) : 0), 0)

/** Days whose minutes are final; a running day counts after clocking out. */
export const closedDays = (row: MonthEmployeeRow) => row.days.filter((day) => !day.running)

/** Second file: month totals per person, one absence column per type. */
export function buildMonthTotalCsvRows(rows: readonly MonthEmployeeRow[], header: readonly string[]): string[][] {
  const lines = rows.map((row) => [
    '',
    row.name,
    decimalHours(row.workMinutes),
    decimalHours(row.pauseMinutes),
    decimalHours(sumDays(closedDays(row), (day) => day.nightMinutes)),
    decimalHours(sumDays(closedDays(row), (day) => (isSunday(day.day) ? day.workMinutes : 0))),
    decimalHours(sumDays(closedDays(row), (day) => (day.holidayName ? day.workMinutes : 0))),
    ...BOOKABLE_LEAVE_TYPES.map((type) => decimalHours(sumDays(row.days, (day) => absenceOfType(day, type)))),
    String(row.incompleteDays),
    String(row.shortBreakDays.length),
    row.siteName ?? '',
  ])
  return [[...header], ...lines]
}

/** `anwesenheit_monat_2026-11.csv` */
export function getMonthCsvFileName(month: string): string {
  return `anwesenheit_monat_${month}.csv`
}

/** `anwesenheit_summen_2026-11.csv` */
export function getMonthTotalsCsvFileName(month: string): string {
  return `anwesenheit_summen_${month}.csv`
}
