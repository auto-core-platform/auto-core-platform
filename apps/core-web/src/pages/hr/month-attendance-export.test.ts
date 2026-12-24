import { describe, expect, it } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import type { AttendanceCalendarDay, AttendanceDayTotals, AttendanceEvent } from '@/api/hr'
import { buildMonthRows } from './month-attendance'
import {
  buildMonthDayCsvRows,
  buildMonthTotalCsvRows,
  getMonthCsvFileName,
  getMonthTotalsCsvFileName,
  type MonthExportLabels,
} from './month-attendance-export'

const ZONE = 'Europe/Vienna'
const ANNA = '11111111-1111-4111-8111-111111111111'
const names = new Map([[ANNA, 'Anna Leiter']])
const TODAY = '2026-12-20'

const labels: MonthExportLabels = {
  locale: 'de-AT',
  absenceType: (type) => deHr.leave.types[type],
  absenceAndWork: (types) => deHr.clock.month.hint.absenceAndWork.replace('{{type}}', types),
  holidayWork: deHr.clock.month.hint.holidayWork,
  noBooking: deHr.clock.month.hint.noBooking,
  incomplete: deHr.clock.month.hint.incomplete,
  shortBreak: (pause) => deHr.clock.summary.breakMissing.replace('{{pause}}', pause),
  yes: 'ja',
  no: 'nein',
}

let seq = 0
const event = (type: AttendanceEvent['type'], occurredAt: string): AttendanceEvent => ({
  id: `e${(seq += 1)}`, employeeId: ANNA, type, source: 'SELF', occurredAt, note: null, createdAt: occurredAt,
  correctsEventId: null, voided: false, voidReason: null, voidedAt: null, needsReview: false,
})
const total = (day: string, workMinutes: number, nightMinutes = 0, pauseMinutes = 0): AttendanceDayTotals => ({
  employeeId: ANNA, day, workMinutes, pauseMinutes, doctorMinutes: 0, nightMinutes, incomplete: false, breakMissing: false,
})
const calendarDay = (day: string, extra: Partial<AttendanceCalendarDay> = {}): AttendanceCalendarDay => ({
  employeeId: ANNA, day, absences: [], holidayName: null, expectedWork: true, ...extra,
})

const csvFor = (events: AttendanceEvent[], totals: AttendanceDayTotals[], calendar: AttendanceCalendarDay[], monthDays: string[]) => {
  const rows = buildMonthRows(events, names, ZONE, totals, { calendar, monthDays })
  return { rows, csv: buildMonthDayCsvRows(rows, ['H'], TODAY, labels).slice(1) }
}

describe('daily payroll CSV (AUT-3015)', () => {
  it('has the columns of the ticket for a normal day, one line per person and day', () => {
    const { csv } = csvFor(
      [event('CLOCK_IN', '2026-12-03T06:20:00Z'), event('CLOCK_OUT', '2026-12-03T16:00:00Z')],
      [total('2026-12-03', 550, 0, 30)],
      [calendarDay('2026-12-03')],
      ['2026-12-03'],
    )
    expect(csv).toEqual([['', 'Anna Leiter', '2026-12-03', 'Donnerstag', '07:20', '17:00', '0,50', '9,17', '', '', '', 'nein', '0,00', '']])
  })

  it('names the absence type and hours and never a diagnosis', () => {
    const { csv } = csvFor([], [], [calendarDay('2026-12-02', { absences: [{ type: 'SICK', minutes: 462 }] })], ['2026-12-02'])
    expect(csv[0].slice(8, 10)).toEqual(['Krankenstand', '7,70'])
    expect(csv[0][13]).toBe('')
  })

  it('marks work on a holiday and on a vacation day', () => {
    const { csv } = csvFor(
      [event('CLOCK_IN', '2026-12-08T07:00:00Z'), event('CLOCK_OUT', '2026-12-08T11:00:00Z'), event('CLOCK_IN', '2026-12-09T07:00:00Z'), event('CLOCK_OUT', '2026-12-09T11:00:00Z')],
      [total('2026-12-08', 240), total('2026-12-09', 240)],
      [
        calendarDay('2026-12-08', { holidayName: 'Mariä Empfängnis', expectedWork: false }),
        calendarDay('2026-12-09', { absences: [{ type: 'VACATION', minutes: 480 }] }),
      ],
      ['2026-12-08', '2026-12-09'],
    )
    expect(csv[0][10]).toBe('Mariä Empfängnis')
    expect(csv[0][13]).toBe('Arbeit am Feiertag')
    expect(csv[1][8]).toBe('Urlaub')
    expect(csv[1][13]).toBe('Urlaub und Arbeit am selben Tag')
  })

  it('writes a too short break into the note column and counts it in the totals (AUT-3009)', () => {
    const { csv, rows } = csvFor([], [{ ...total('2026-12-03', 600, 0, 1), breakMissing: true }], [], ['2026-12-03'])
    expect(csv[0][13]).toBe('Pause zu kurz: 0:01 von 0:30 h')
    expect(buildMonthTotalCsvRows(rows, ['H'])[1].at(-1)).toBe('1')
  })

  it('marks "Keine Buchung" only for past scheduled days', () => {
    const days = ['2026-12-05', '2026-12-18', '2026-12-20', '2026-12-21']
    const { csv } = csvFor([], [], days.map((day) => calendarDay(day, { expectedWork: day !== '2026-12-05' })), days)
    expect(csv.map((line) => line[13])).toEqual(['', 'Keine Buchung', '', ''])
  })

  it('keeps night hours, Sunday and holiday per calendar day for a shift over midnight', () => {
    // Saturday 26.12. 22:00 to Sunday 27.12. 06:00 Vienna
    const { csv, rows } = csvFor(
      [event('CLOCK_IN', '2026-12-26T21:00:00Z'), event('CLOCK_OUT', '2026-12-27T05:00:00Z')],
      [total('2026-12-26', 120, 120), total('2026-12-27', 360, 360)],
      [calendarDay('2026-12-26', { holidayName: 'Stefanitag', expectedWork: false }), calendarDay('2026-12-27', { expectedWork: false })],
      ['2026-12-26', '2026-12-27'],
    )
    expect(csv.map((line) => [line[10], line[11], line[12]])).toEqual([['Stefanitag', 'nein', '2,00'], ['', 'ja', '6,00']])
    const totals = buildMonthTotalCsvRows(rows, ['H'])[1]
    expect(totals.slice(2, 7)).toEqual(['8,00', '0,00', '8,00', '6,00', '2,00'])
  })
})

describe('monthly totals CSV', () => {
  it('sums one line per person with an absence column per type', () => {
    const calendar = [
      calendarDay('2026-12-01', { absences: [{ type: 'VACATION', minutes: 480 }] }),
      calendarDay('2026-12-02', { absences: [{ type: 'VACATION', minutes: 240 }, { type: 'TIME_OFF_IN_LIEU', minutes: 240 }] }),
      calendarDay('2026-12-03', { absences: [{ type: 'SICK', minutes: null }] }),
    ]
    const { rows } = csvFor([], [], calendar, ['2026-12-01', '2026-12-02', '2026-12-03'])
    expect(buildMonthTotalCsvRows(rows, ['H'])).toEqual([
      ['H'],
      ['', 'Anna Leiter', '0,00', '0,00', '0,00', '0,00', '0,00', '12,00', '4,00', '0,00', '0,00', '0,00', '0,00', '0', '0'],
    ])
  })

  it('names both files by month', () => {
    expect(getMonthCsvFileName('2026-11')).toBe('anwesenheit_monat_2026-11.csv')
    expect(getMonthTotalsCsvFileName('2026-11')).toBe('anwesenheit_summen_2026-11.csv')
  })
})
