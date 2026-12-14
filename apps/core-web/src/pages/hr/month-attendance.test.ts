import { describe, expect, it } from 'vitest'

import type { AttendanceEvent } from '@/api/hr'
import { buildMonthCsvRows, buildMonthRows, formatHoursMinutes, getMonthCsvFileName, sortMonthRows } from './month-attendance'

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

describe('buildMonthRows', () => {
  const today = '2026-12-14'

  it('sums work, break and doctor per employee over several days', () => {
    const events = [...fullDay(ANNA, '2026-11-03'), ...fullDay(ANNA, '2026-11-04'), ...fullDay(BERND, '2026-11-03')]
    const [anna, bernd] = buildMonthRows(events, names, ZONE, today)
    expect(anna).toMatchObject({ name: 'Anna Leiter', workMinutes: 2 * 510, pauseMinutes: 2 * 30, workDays: 2, incompleteDays: 0 })
    expect(bernd).toMatchObject({ name: 'Bernd Mechaniker', workMinutes: 510, workDays: 1 })
  })

  it('flags a past day without clock-out and an auto-closed day as incomplete', () => {
    const events = [
      event(ANNA, 'CLOCK_IN', '2026-11-03T07:00:00Z'),
      ...fullDay(ANNA, '2026-11-04').slice(0, 3),
      event(BERND, 'CLOCK_IN', '2026-11-05T07:00:00Z'),
      event(BERND, 'CLOCK_OUT', '2026-11-05T15:00:00Z', { source: 'AUTO_SHIFT_CLOSE', needsReview: true }),
    ]
    const [anna, bernd] = buildMonthRows(events, names, ZONE, today)
    expect(anna.incompleteDays).toBe(2)
    expect(bernd).toMatchObject({ incompleteDays: 1, autoClosedCount: 1 })
  })

  it('ignores voided events, counts corrections and keeps employees without events', () => {
    const events = [
      ...fullDay(ANNA, '2026-11-03'),
      event(ANNA, 'CLOCK_IN', '2026-11-03T05:00:00Z', { voided: true }),
      event(ANNA, 'CLOCK_OUT', '2026-11-10T16:00:00Z', { correctsEventId: 'x', source: 'CORRECTION' }),
    ]
    const [anna, bernd] = buildMonthRows(events, names, ZONE, today)
    expect(anna.workMinutes).toBe(510)
    expect(anna.correctionCount).toBe(1)
    expect(bernd).toMatchObject({ workMinutes: 0, days: [] })
  })

  it('assigns events near midnight to the tenant-local day', () => {
    const events = [event(ANNA, 'CLOCK_IN', '2026-11-03T23:30:00Z'), event(ANNA, 'CLOCK_OUT', '2026-11-04T00:30:00Z')]
    const [anna] = buildMonthRows(events, names, ZONE, today)
    expect(anna.days.map((d) => d.day)).toEqual(['2026-11-04'])
    expect(anna.workMinutes).toBe(60)
  })

  it('counts an open interval up to now only on today and does not flag today as incomplete', () => {
    const now = new Date('2026-12-14T10:00:00Z')
    const [anna] = buildMonthRows([event(ANNA, 'CLOCK_IN', '2026-12-14T08:00:00Z')], names, ZONE, today, now)
    expect(anna).toMatchObject({ workMinutes: 120, incompleteDays: 0 })
  })
})

describe('CSV', () => {
  it('lists every day with times and a total row per employee', () => {
    const rows = buildMonthRows(fullDay(ANNA, '2026-11-03'), names, ZONE, '2026-12-14')
    const csv = buildMonthCsvRows(rows, { header: ['Mitarbeiter', 'Datum'], total: 'Summe', incomplete: 'Unvollständig' })
    expect(csv[1]).toEqual(['Anna Leiter', '2026-11-03', '08:00', '17:00', '8:30', '0:30', '0:00', ''])
    expect(csv.at(-1)?.slice(0, 2)).toEqual(['Bernd Mechaniker', 'Summe'])
    expect(csv).toContainEqual(['Anna Leiter', 'Summe', '', '', '8:30', '0:30', '0:00', ''])
  })

  it('formats minutes and file name', () => {
    expect(formatHoursMinutes(550)).toBe('9:10')
    expect(getMonthCsvFileName('2026-11')).toBe('anwesenheit_monat_2026-11.csv')
  })
})

describe('former employees and sorting', () => {
  const FORMER = '33333333-3333-4333-8333-333333333333'

  it('keeps events of an employee outside the roster as a row and in the CSV', () => {
    const rows = buildMonthRows(fullDay(FORMER, '2026-11-03'), names, ZONE, '2026-12-14', new Date(), { known: new Map([[FORMER, 'Carl Ehemalig']]) })
    expect(rows.map((r) => r.name)).toContain('Carl Ehemalig')
    const csv = buildMonthCsvRows(rows, { header: ['M'], total: 'Summe', incomplete: 'U' })
    expect(csv).toContainEqual(['Carl Ehemalig', 'Summe', '', '', '8:30', '0:30', '0:00', ''])
    const unnamed = buildMonthRows(fullDay(FORMER, '2026-11-03'), names, ZONE, '2026-12-14', new Date(), { unknown: 'Ehemalig' })
    expect(unnamed.find((r) => r.employeeId === FORMER)?.name).toBe('Ehemalig')
  })

  it('sorts by numeric value, not by formatted text', () => {
    const rows = buildMonthRows([...fullDay(ANNA, '2026-11-03'), event(BERND, 'CLOCK_IN', '2026-11-03T07:00:00Z'), event(BERND, 'CLOCK_OUT', '2026-11-03T08:00:00Z')], names, ZONE, '2026-12-14')
    expect(sortMonthRows(rows, 'workMinutes', 'asc').map((r) => r.name)).toEqual(['Bernd Mechaniker', 'Anna Leiter'])
    expect(sortMonthRows(rows, 'workMinutes', 'desc').map((r) => r.name)).toEqual(['Anna Leiter', 'Bernd Mechaniker'])
  })
})
