import { describe, expect, it } from 'vitest'

import type { AttendanceDayTotals, AttendanceEvent } from '@/api/hr'
import { buildMonthRows, formatHoursMinutes, sortDaysForReview, sortMonthRows, withConfiguredShortBreaks } from './month-attendance'
import { buildMonthDayCsvRows, type MonthExportLabels } from './month-attendance-export'

const ZONE = 'Europe/Vienna'
const ANNA = '11111111-1111-4111-8111-111111111111'
const BERND = '22222222-2222-4222-8222-222222222222'
const names = new Map([[ANNA, 'Anna Leiter'], [BERND, 'Bernd Mechaniker']])

let seq = 0
function event(employeeId: string, type: AttendanceEvent['type'], occurredAt: string, extra: Partial<AttendanceEvent> = {}): AttendanceEvent {
  seq += 1
  return {
    id: `e${seq}`, employeeId, type, source: 'SELF', occurredAt, note: null, createdAt: occurredAt,
    correctsEventId: null, voided: false, voidReason: null, voidedAt: null, needsReview: false, ...extra,
  }
}

// 2026-11 is CET (UTC+1): 08:00 local = 07:00Z
const fullDay = (employeeId: string, day: string) => [
  event(employeeId, 'CLOCK_IN', `${day}T07:00:00Z`),
  event(employeeId, 'PAUSE', `${day}T11:00:00Z`),
  event(employeeId, 'CLOCK_IN', `${day}T11:30:00Z`),
  event(employeeId, 'CLOCK_OUT', `${day}T16:00:00Z`),
]

const total = (employeeId: string, day: string, workMinutes: number, extra: Partial<AttendanceDayTotals> = {}): AttendanceDayTotals => ({
  employeeId, day, workMinutes, pauseMinutes: 0, doctorMinutes: 0, nightMinutes: 0, incomplete: false, breakMissing: false, shifts: [], ...extra,
})
const shift = (startAt: string, endAt: string | null, workMinutes: number, pauseMinutes = 0, running = false) => ({
  startAt, endAt, workMinutes, pauseMinutes, doctorMinutes: 0, running,
})
const fullDayTotals = (employeeId: string, day: string) => [
  total(employeeId, day, 510, { pauseMinutes: 30, shifts: [shift(`${day}T07:00:00Z`, `${day}T16:00:00Z`, 510, 30)] }),
]

describe('buildMonthRows', () => {
  it('sums the server day totals per employee over several days', () => {
    const events = [...fullDay(ANNA, '2026-11-03'), ...fullDay(ANNA, '2026-11-04'), ...fullDay(BERND, '2026-11-03')]
    const totals = [...fullDayTotals(ANNA, '2026-11-03'), ...fullDayTotals(ANNA, '2026-11-04'), ...fullDayTotals(BERND, '2026-11-03')]
    const [anna, bernd] = buildMonthRows(events, names, ZONE, totals)
    expect(anna).toMatchObject({ name: 'Anna Leiter', workMinutes: 2 * 510, pauseMinutes: 2 * 30, workDays: 2, incompleteDays: 0 })
    expect(bernd).toMatchObject({ name: 'Bernd Mechaniker', workMinutes: 510, workDays: 1 })
  })

  it('shows a night shift per day (2:00 h and 5:30 h, sum 7:30 h) and both days complete (AUT-2997)', () => {
    // 08.12. 22:00 to 09.12. 06:00 Vienna, break 02:00-02:30
    const events = [
      event(ANNA, 'CLOCK_IN', '2026-12-08T21:00:00Z'),
      event(ANNA, 'PAUSE', '2026-12-09T01:00:00Z'),
      event(ANNA, 'CLOCK_IN', '2026-12-09T01:30:00Z'),
      event(ANNA, 'CLOCK_OUT', '2026-12-09T05:00:00Z'),
    ]
    const totals = [total(ANNA, '2026-12-08', 120), total(ANNA, '2026-12-09', 330, { pauseMinutes: 30 })]
    const [anna] = buildMonthRows(events, names, ZONE, totals)
    expect(anna.days.map((d) => [d.day, formatHoursMinutes(d.workMinutes), d.incomplete])).toEqual([
      ['2026-12-08', '2:00', false],
      ['2026-12-09', '5:30', false],
    ])
    expect(formatHoursMinutes(anna.workMinutes)).toBe('7:30')
  })

  it('flags a past day the server calls incomplete and an auto-closed day', () => {
    const events = [
      event(ANNA, 'CLOCK_IN', '2026-11-03T07:00:00Z'),
      event(BERND, 'CLOCK_IN', '2026-11-05T07:00:00Z'),
      event(BERND, 'CLOCK_OUT', '2026-11-05T15:00:00Z', { source: 'AUTO_SHIFT_CLOSE', needsReview: true }),
    ]
    const totals = [total(ANNA, '2026-11-03', 0, { incomplete: true }), total(BERND, '2026-11-05', 480)]
    const [anna, bernd] = buildMonthRows(events, names, ZONE, totals)
    expect(anna.incompleteDays).toBe(1)
    expect(bernd).toMatchObject({ incompleteDays: 1, autoClosedCount: 1 })
  })

  it('AUT-3011: counts a complete long shift as complete, an auto-closed night shift as incomplete on both days', () => {
    const flag = { needsReview: true }
    const events = [
      event(ANNA, 'CLOCK_IN', '2026-11-03T05:00:00Z', flag),
      event(ANNA, 'CLOCK_OUT', '2026-11-03T20:00:00Z', flag),
      event(BERND, 'CLOCK_IN', '2026-11-05T17:00:00Z', flag),
      event(BERND, 'CLOCK_OUT', '2026-11-06T07:00:00Z', { ...flag, source: 'AUTO_SHIFT_CLOSE' }),
    ]
    const [anna, bernd] = buildMonthRows(events, names, ZONE, [])
    expect(anna.incompleteDays).toBe(0)
    expect(bernd.incompleteDays).toBe(2)
  })

  it('ignores voided events, counts corrections and keeps employees without events', () => {
    const events = [
      ...fullDay(ANNA, '2026-11-03'),
      event(ANNA, 'CLOCK_IN', '2026-11-03T05:00:00Z', { voided: true }),
      event(ANNA, 'CLOCK_OUT', '2026-11-10T16:00:00Z', { correctsEventId: 'x', source: 'CORRECTION' }),
    ]
    const [anna, bernd] = buildMonthRows(events, names, ZONE, fullDayTotals(ANNA, '2026-11-03'))
    expect(anna.workMinutes).toBe(510)
    expect(anna.correctionCount).toBe(1)
    expect(bernd).toMatchObject({ workMinutes: 0, days: [] })
  })

  it('assigns events near midnight to the tenant-local day', () => {
    const events = [event(ANNA, 'CLOCK_IN', '2026-11-03T23:30:00Z'), event(ANNA, 'CLOCK_OUT', '2026-11-04T00:30:00Z')]
    const [anna] = buildMonthRows(events, names, ZONE, [total(ANNA, '2026-11-04', 60)])
    expect(anna.days.map((d) => d.day)).toEqual(['2026-11-04'])
    expect(anna.workMinutes).toBe(60)
  })

  it('shows a day that only carries minutes from a shift of the previous month (month change)', () => {
    const events = [event(ANNA, 'CLOCK_OUT', '2027-01-01T05:00:00Z')]
    const [anna] = buildMonthRows(events, names, ZONE, [total(ANNA, '2027-01-01', 360)])
    expect(anna).toMatchObject({ workMinutes: 360, workDays: 1, incompleteDays: 0 })
  })

  it('shows the empty state for a month without events or totals', () => {
    const [anna, bernd] = buildMonthRows([], names, ZONE, [])
    expect([anna.days, bernd.days]).toEqual([[], []])
  })
})

describe('month days', () => {
  it('formats minutes', () => {
    expect(formatHoursMinutes(550)).toBe('9:10')
  })

  it('lists every day of the month and adds a row for an absent former employee, not for a holiday alone', () => {
    const FORMER = '33333333-3333-4333-8333-333333333333'
    const calendar = [
      { employeeId: FORMER, day: '2026-11-03', absences: [{ type: 'SICK' as const, minutes: 480 }], holidayName: null, expectedWork: false },
      { employeeId: '44444444-4444-4444-8444-444444444444', day: '2026-11-03', absences: [], holidayName: 'Feiertag', expectedWork: false },
    ]
    const rows = buildMonthRows([], names, ZONE, [], { calendar, monthDays: ['2026-11-02', '2026-11-03'] })
    expect(rows.map((r) => r.employeeId).sort()).toEqual([ANNA, BERND, FORMER].sort())
    expect(rows.find((r) => r.employeeId === FORMER)?.days.map((d) => [d.day, d.absences.length])).toEqual([['2026-11-02', 0], ['2026-11-03', 1]])
  })
})

describe('short breaks (AUT-3009)', () => {
  const totals = [
    total(ANNA, '2026-11-03', 600, { breakMissing: true }),
    total(ANNA, '2026-11-04', 600, { pauseMinutes: 30 }),
    total(ANNA, '2026-11-05', 600, { pauseMinutes: 1, breakMissing: true }),
  ]

  it('collects the affected days per employee', () => {
    const [anna, bernd] = buildMonthRows([], names, ZONE, totals)
    expect(anna.shortBreakDays).toEqual(['2026-11-03', '2026-11-05'])
    expect(bernd.shortBreakDays).toEqual([])
  })
})

describe('former employees and sorting', () => {
  const FORMER = '33333333-3333-4333-8333-333333333333'

  it('keeps events of an employee outside the roster as a row', () => {
    const rows = buildMonthRows(fullDay(FORMER, '2026-11-03'), names, ZONE, fullDayTotals(FORMER, '2026-11-03'), { known: new Map([[FORMER, 'Carl Ehemalig']]) })
    expect(rows.map((r) => r.name)).toContain('Carl Ehemalig')
    const unnamed = buildMonthRows(fullDay(FORMER, '2026-11-03'), names, ZONE, fullDayTotals(FORMER, '2026-11-03'), { unknown: 'Ehemalig' })
    expect(unnamed.find((r) => r.employeeId === FORMER)?.name).toBe('Ehemalig')
  })

  it('sorts by numeric value, not by formatted text', () => {
    const rows = buildMonthRows([...fullDay(ANNA, '2026-11-03'), event(BERND, 'CLOCK_IN', '2026-11-03T07:00:00Z'), event(BERND, 'CLOCK_OUT', '2026-11-03T08:00:00Z')], names, ZONE, [...fullDayTotals(ANNA, '2026-11-03'), total(BERND, '2026-11-03', 60)])
    expect(sortMonthRows(rows, 'workMinutes', 'asc').map((r) => r.name)).toEqual(['Bernd Mechaniker', 'Anna Leiter'])
    expect(sortMonthRows(rows, 'workMinutes', 'desc').map((r) => r.name)).toEqual(['Anna Leiter', 'Bernd Mechaniker'])
  })
})

describe('withConfiguredShortBreaks (AUT-3010)', () => {
  const day = { day: '2026-12-07', workMinutes: 600, pauseMinutes: 30, doctorMinutes: 0, shifts: [], running: false, incomplete: false, breakMissing: false, booked: true, nightMinutes: 0, absences: [], holidayName: null, expectedWork: true }
  const row = {
    employeeId: 'e1', name: 'Anna', workMinutes: 600, pauseMinutes: 30, doctorMinutes: 0, workDays: 1, incompleteDays: 0, running: false,
    shortBreakDays: [], autoClosedCount: 0, correctionCount: 0, days: [day],
  }
  const hint = { kind: 'BREAK' as const, day: '2026-12-07', actualMinutes: 30, limitMinutes: 45, weeks: null }

  it('flags the day against the configured limit, also in the CSV', () => {
    const [result] = withConfiguredShortBreaks([row], [{ employeeId: 'e1', hints: [hint], weeks: [] }])

    expect(result?.shortBreakDays).toEqual(['2026-12-07'])
    const labels: MonthExportLabels = {
      locale: 'de-AT', absenceType: (type) => type, absenceAndWork: (types) => types, holidayWork: '', noBooking: '',
      incomplete: '', running: '', shortBreak: (pause, limit) => `${pause}/${limit}`, yes: 'ja', no: 'nein',
    }
    const csv = buildMonthDayCsvRows([result!], [], '2026-12-20', labels)
    expect(csv[1]?.at(-1)).toBe('0:30/0:45')
  })

  it('clears the fixed-rule flag when the limits raise no hint, and keeps it without hints data', () => {
    const flagged = { ...row, shortBreakDays: ['2026-12-07'], days: [{ ...day, breakMissing: true }] }

    expect(withConfiguredShortBreaks([flagged], [{ employeeId: 'e1', hints: [], weeks: [] }])[0]?.shortBreakDays).toEqual([])
    expect(withConfiguredShortBreaks([flagged], undefined)[0]?.shortBreakDays).toEqual(['2026-12-07'])
  })
})

describe('sortDaysForReview (AUT-3017)', () => {
  it('WHEN a month has incomplete days THEN they come first, each group by date', () => {
    const day = (date: string, incomplete: boolean) => ({ day: date, booked: true, incomplete, workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, nightMinutes: 0, shifts: [], running: false, breakMissing: false, absences: [], holidayName: null, expectedWork: false })
    const sorted = sortDaysForReview([day('2026-08-01', false), day('2026-08-03', true), day('2026-08-02', true)])
    expect(sorted.map((entry) => entry.day)).toEqual(['2026-08-02', '2026-08-03', '2026-08-01'])
  })
})
