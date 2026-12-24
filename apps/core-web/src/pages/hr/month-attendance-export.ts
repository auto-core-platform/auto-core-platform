import type { AttendanceCalendarDay } from '@/api/hr'
import { BOOKABLE_LEAVE_TYPES } from '@/components/hr/leave-type'
import { csvDecimal } from '@/lib/csv'
import { formatIsoDatePartsLocalized } from '@/lib/format'
import { formatHoursMinutes, type MonthDay, type MonthEmployeeRow } from './month-attendance'

type AbsenceType = AttendanceCalendarDay['absences'][number]['type']

export type MonthExportLabels = {
  locale: string
  absenceType: (type: AbsenceType) => string
  absenceAndWork: (types: string) => string
  holidayWork: string
  noBooking: string
  incomplete: string
  shortBreak: (pause: string) => string
  yes: string
  no: string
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

const worked = (day: MonthDay) => day.workMinutes > 0 || day.firstIn !== null

/** What payroll has to look at on this day. "No booking" only for past scheduled days. */
export function dayHints(day: MonthDay, today: string, labels: MonthExportLabels): string[] {
  const hints: string[] = []
  if (worked(day) && day.absences.length > 0) hints.push(labels.absenceAndWork(absenceTypeText(day, labels)))
  if (worked(day) && day.holidayName) hints.push(labels.holidayWork)
  const missing = day.expectedWork && day.absences.length === 0 && !worked(day) && day.lastOut === null && day.doctorMinutes === 0
  if (missing && day.day < today) hints.push(labels.noBooking)
  if (day.incomplete) hints.push(labels.incomplete)
  if (day.breakMissing) hints.push(labels.shortBreak(formatHoursMinutes(day.pauseMinutes)))
  return hints
}

/** One line per person and day; the personnel number stays empty until employees have one (AUT-3065). */
export function buildMonthDayCsvRows(
  rows: readonly MonthEmployeeRow[],
  header: readonly string[],
  today: string,
  labels: MonthExportLabels,
): string[][] {
  const lines = rows.flatMap((row) =>
    row.days.map((day) => {
      const absence = absenceMinutes(day)
      return [
        '',
        row.name,
        day.day,
        weekdayName(day.day, labels.locale),
        day.firstIn ?? '',
        day.lastOut ?? '',
        decimalHours(day.pauseMinutes),
        decimalHours(day.workMinutes),
        absenceTypeText(day, labels),
        absence === null ? '' : decimalHours(absence),
        day.holidayName ?? '',
        isSunday(day.day) ? labels.yes : labels.no,
        decimalHours(day.nightMinutes),
        dayHints(day, today, labels).join(', '),
      ]
    }),
  )
  return [[...header], ...lines]
}

const sumDays = (days: readonly MonthDay[], minutes: (day: MonthDay) => number) =>
  days.reduce((sum, day) => sum + minutes(day), 0)

const absenceOfType = (day: MonthDay, type: AbsenceType) =>
  day.absences.reduce((sum, absence) => sum + (absence.type === type ? (absence.minutes ?? 0) : 0), 0)

/** Second file: month totals per person, one absence column per type. */
export function buildMonthTotalCsvRows(rows: readonly MonthEmployeeRow[], header: readonly string[]): string[][] {
  const lines = rows.map((row) => [
    '',
    row.name,
    decimalHours(row.workMinutes),
    decimalHours(row.pauseMinutes),
    decimalHours(sumDays(row.days, (day) => day.nightMinutes)),
    decimalHours(sumDays(row.days, (day) => (isSunday(day.day) ? day.workMinutes : 0))),
    decimalHours(sumDays(row.days, (day) => (day.holidayName ? day.workMinutes : 0))),
    ...BOOKABLE_LEAVE_TYPES.map((type) => decimalHours(sumDays(row.days, (day) => absenceOfType(day, type)))),
    String(row.incompleteDays),
    String(row.shortBreakDays.length),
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
