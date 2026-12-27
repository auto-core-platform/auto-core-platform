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
  running: deHr.clock.month.csv.running,
  shortBreak: (pause, limit) => deHr.clock.summary.breakMissing.replace('{{pause}}', pause).replace('{{limit}}', limit),
  yes: 'ja',
  no: 'nein',
}

let seq = 0
const event = (type: AttendanceEvent['type'], occurredAt: string): AttendanceEvent => ({
  id: `e${(seq += 1)}`, employeeId: ANNA, type, source: 'SELF', occurredAt, note: null, createdAt: occurredAt,
  correctsEventId: null, voided: false, voidReason: null, voidedAt: null, needsReview: false,
})
const shift = (startAt: string, endAt: string | null, workMinutes: number, pauseMinutes = 0, running = false) => ({
  startAt, endAt, workMinutes, pauseMinutes, doctorMinutes: 0, running,
})
const total = (day: string, workMinutes: number, nightMinutes = 0, pauseMinutes = 0, shifts: AttendanceDayTotals['shifts'] = []): AttendanceDayTotals => ({
  employeeId: ANNA, day, workMinutes, pauseMinutes, doctorMinutes: 0, nightMinutes, incomplete: false, breakMissing: false, shifts,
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
      [total('2026-12-03', 550, 0, 30, [shift('2026-12-03T06:20:00Z', '2026-12-03T16:00:00Z', 550, 30)])],
      [calendarDay('2026-12-03')],
      ['2026-12-03'],
    )
    expect(csv).toEqual([['', 'Anna Leiter', '2026-12-03', 'Donnerstag', '07:20', '17:00', '0,50', '9,17', '', '', '', 'nein', '0,00', '', '']])
  })

  it('names the absence type and hours and never a diagnosis', () => {
    const { csv } = csvFor([], [], [calendarDay('2026-12-02', { absences: [{ type: 'SICK', minutes: 462 }] })], ['2026-12-02'])
    expect(csv[0].slice(8, 10)).toEqual(['Krankenstand', '7,70'])
    expect(csv[0][13]).toBe('')
  })

  it('AUT-3088: counts a sick day inside charged vacation once, in the daily and the totals CSV', () => {
    // The calendar gives the hours to the vacation and none to the sick leave recorded on the same day.
    const absences = [{ type: 'VACATION' as const, minutes: 480 }, { type: 'SICK' as const, minutes: 0 }]
    const { csv, rows } = csvFor([], [], [calendarDay('2026-12-02', { absences })], ['2026-12-02'])
    expect(csv[0].slice(8, 10)).toEqual(['Urlaub + Krankenstand', '8,00'])

    const header = buildMonthTotalCsvRows(rows, [])[1]
    expect(header.filter((value) => value === '8,00')).toHaveLength(1)
  })

  it('marks work on a holiday and on a vacation day', () => {
    const { csv } = csvFor(
      [event('CLOCK_IN', '2026-12-08T07:00:00Z'), event('CLOCK_OUT', '2026-12-08T11:00:00Z'), event('CLOCK_IN', '2026-12-09T07:00:00Z'), event('CLOCK_OUT', '2026-12-09T11:00:00Z')],
      [
        total('2026-12-08', 240, 0, 0, [shift('2026-12-08T07:00:00Z', '2026-12-08T11:00:00Z', 240)]),
        total('2026-12-09', 240, 0, 0, [shift('2026-12-09T07:00:00Z', '2026-12-09T11:00:00Z', 240)]),
      ],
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
    expect(buildMonthTotalCsvRows(rows, ['H'])[1].at(-2)).toBe('1')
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

describe('shifts in the daily CSV (AUT-3016)', () => {
  const inOutPauseWork = (line: string[]) => line.slice(4, 8)

  it('writes one row per shift and the figures of the whole day on the last one only', () => {
    const { csv } = csvFor(
      [],
      [{
        ...total('2026-12-03', 600, 60, 1, [shift('2026-12-03T05:00:00Z', '2026-12-03T09:00:00Z', 240), shift('2026-12-03T10:00:00Z', '2026-12-03T16:01:00Z', 360, 1)]),
        breakMissing: true,
      }],
      [calendarDay('2026-12-03', { absences: [{ type: 'VACATION', minutes: 480 }] })],
      ['2026-12-03'],
    )
    expect(csv.map(inOutPauseWork)).toEqual([['06:00', '10:00', '0,00', '4,00'], ['11:00', '17:01', '0,02', '6,00']])
    expect(csv.map((line) => [line[9], line[12], line[13]])).toEqual([
      ['', '', ''],
      ['8,00', '1,00', 'Urlaub und Arbeit am selben Tag, Pause zu kurz: 0:01 von 0:30 h'],
    ])
  })

  it('ends a shift cut at midnight at 24:00', () => {
    const { csv } = csvFor([], [total('2026-12-03', 120, 120, 0, [shift('2026-12-03T21:00:00Z', '2026-12-03T23:00:00Z', 120)])], [], ['2026-12-03'])
    expect(inOutPauseWork(csv[0])).toEqual(['22:00', '24:00', '0,00', '2,00'])
  })

  it('marks a running day, leaves its running cells empty and keeps the day out of the totals', () => {
    const { csv, rows } = csvFor(
      [],
      [
        total('2026-12-03', 480, 0, 0, [shift('2026-12-03T07:00:00Z', '2026-12-03T15:00:00Z', 480)]),
        total('2026-12-04', 300, 60, 0, [shift('2026-12-04T05:00:00Z', '2026-12-04T07:00:00Z', 120), shift('2026-12-04T08:00:00Z', null, 180, 0, true)]),
      ],
      [],
      ['2026-12-03', '2026-12-04'],
    )
    expect(csv.slice(1).map((line) => [...inOutPauseWork(line), line[12], line[13]])).toEqual([
      ['06:00', '08:00', '0,00', '2,00', '', 'läuft noch'],
      ['09:00', '', '', '', '', 'läuft noch'],
    ])
    expect(rows[0]).toMatchObject({ running: true, workMinutes: 480, workDays: 1 })
    expect(buildMonthTotalCsvRows(rows, ['H'])[1].slice(2, 5)).toEqual(['8,00', '0,00', '0,00'])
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
      ['', 'Anna Leiter', '0,00', '0,00', '0,00', '0,00', '0,00', '12,00', '4,00', '0,00', '0,00', '0,00', '0,00', '0', '0', ''],
    ])
  })

  it('names both files by month', () => {
    expect(getMonthCsvFileName('2026-11')).toBe('anwesenheit_monat_2026-11.csv')
    expect(getMonthTotalsCsvFileName('2026-11')).toBe('anwesenheit_summen_2026-11.csv')
  })
})
