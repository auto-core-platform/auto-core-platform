// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildDayWindow, buildSlots, closingTimeOf, getEffectiveHours, bookingHoursConflict, outsideOpeningHours } from './planner-hours'

const weekdayOpenings = [
  { weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' },
]

describe('planner-hours', () => {
  it('uses short holiday hours instead of weekday openings', () => {
    const hours = getEffectiveHours('2026-08-21', weekdayOpenings, [
      {
        date: '2026-08-21',
        name: 'Bridge day',
        isClosed: false,
        openTime: '10:00',
        closeTime: '14:00',
      },
    ])

    expect(hours.isClosed).toBe(false)
    expect(hours.openTime).toBe('10:00')
    expect(hours.closeTime).toBe('14:00')
    expect(hours.holidayName).toBe('Bridge day')
  })

  it('builds slots from short holiday hours', () => {
    const hours = getEffectiveHours('2026-08-21', weekdayOpenings, [
      {
        date: '2026-08-21',
        name: 'Bridge day',
        isClosed: false,
        openTime: '10:00',
        closeTime: '12:00',
      },
    ])

    const slots = buildSlots(hours, 60, 'Europe/Vienna', '2026-08-21')
    expect(slots).toHaveLength(2)
    expect(slots[0].label).toBe('10:00')
    expect(slots[1].label).toBe('11:00')
  })

  it('marks the slots inside the break (AUT-2154)', () => {
    const hours = getEffectiveHours(
      '2026-08-21',
      [{ ...weekdayOpenings[0], breakStart: '12:00', breakEnd: '12:30' }],
      [],
    )
    const slots = buildSlots(hours, 30, 'Europe/Vienna', '2026-08-21')
    expect(slots.filter((slot) => slot.isBreak).map((slot) => slot.label)).toEqual(['12:00'])
    expect(slots.find((slot) => slot.label === '12:30')?.isBreak).toBe(false)
  })

  it('has no closing time on a closed day, so "until closing" is not offered (AUT-2073)', () => {
    const sunday = getEffectiveHours('2026-12-06', weekdayOpenings, [])
    expect(sunday.isClosed).toBe(true)
    expect(closingTimeOf(sunday, buildDayWindow(sunday, 'Europe/Vienna', '2026-12-06'))).toBeNull()

    const friday = getEffectiveHours('2026-08-21', weekdayOpenings, [])
    const window = buildDayWindow(friday, 'Europe/Vienna', '2026-08-21')
    expect(closingTimeOf(friday, window)).toEqual(window.end)
  })

  describe('bookingHoursConflict (AUT-2137)', () => {
    const now = new Date('2026-08-01T00:00:00.000Z')
    const booking = (start: string, end: string, occupancyKind = 'BOOKING') => ({
      occupancyKind,
      scheduledStartAt: start,
      scheduledEndAt: end,
    })
    const open = getEffectiveHours('2026-08-21', weekdayOpenings, [])
    const closed = getEffectiveHours('2026-08-21', weekdayOpenings, [
      { date: '2026-08-21', name: 'Betriebsversammlung', isClosed: true },
    ])

    it('flags a booking on a closed day', () => {
      expect(
        bookingHoursConflict(
          booking('2026-08-21T08:00:00Z', '2026-08-21T09:30:00Z'),
          closed,
          'Europe/Vienna',
          '2026-08-21',
          now,
        ),
      ).toEqual({ kind: 'CLOSED', holidayName: 'Betriebsversammlung' })
    })

    it('reports a closed weekday as CLOSED without a holiday name', () => {
      const saturday = getEffectiveHours('2026-08-22', weekdayOpenings, [])
      expect(
        bookingHoursConflict(booking('2026-08-22T08:00:00Z', '2026-08-22T09:30:00Z'), saturday, 'Europe/Vienna', '2026-08-22', now),
      ).toEqual({ kind: 'CLOSED', holidayName: undefined })
    })

    it('flags a booking that ends after closing time, not one inside the window', () => {
      const late = booking('2026-08-21T14:00:00Z', '2026-08-21T16:00:00Z')
      const inside = booking('2026-08-21T08:00:00Z', '2026-08-21T09:30:00Z')
      expect([
        bookingHoursConflict(late, open, 'Europe/Vienna', '2026-08-21', now),
        bookingHoursConflict(inside, open, 'Europe/Vienna', '2026-08-21', now),
      ]).toEqual([{ kind: 'OUTSIDE_HOURS' }, null])
    })

    it('ignores floor occupancy and appointments that already ended', () => {
      const floor = booking('2026-08-21T08:00:00Z', '2026-08-21T09:30:00Z', 'UNSCHEDULED_ON_FLOOR')
      const ended = booking('2026-08-21T08:00:00Z', '2026-08-21T09:30:00Z')
      expect([
        bookingHoursConflict(floor, closed, 'Europe/Vienna', '2026-08-21', now),
        bookingHoursConflict(ended, closed, 'Europe/Vienna', '2026-08-21', new Date('2026-08-22T00:00:00Z')),
      ]).toEqual([null, null])
    })
  })

  describe('multi-day bookings (AUT-2411)', () => {
    const tz = 'Europe/Vienna'
    const now = new Date('2026-12-01T00:00:00Z')
    const openings = [4, 5, 6].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: weekday === 6 ? '12:00' : '17:00' }))
    const hoursOf = (date: string) => getEffectiveHours(date, openings, [])
    const check = (start: string, end: string, date: string) =>
      bookingHoursConflict({ occupancyKind: 'BOOKING', scheduledStartAt: start, scheduledEndAt: end }, hoursOf(date), tz, date, now)

    it('flags no day of Thu 11:00 - Sat 11:00 inside the opening hours', () => {
      const start = '2026-12-10T10:00:00Z'
      const end = '2026-12-12T10:00:00Z'
      expect(['2026-12-10', '2026-12-11', '2026-12-12'].map((date) => check(start, end, date))).toEqual([null, null, null])
    })

    it('still flags the part that ends after closing on the last day', () => {
      const start = '2026-12-10T10:00:00Z'
      const end = '2026-12-12T12:00:00Z'
      expect(['2026-12-10', '2026-12-11', '2026-12-12'].map((date) => check(start, end, date))).toEqual([null, null, { kind: 'OUTSIDE_HOURS' }])
    })

    it('still flags a first day that starts before opening', () => {
      expect(check('2026-12-10T06:30:00Z', '2026-12-11T10:00:00Z', '2026-12-10')).toBeNull()
      expect(check('2026-12-10T06:00:00Z', '2026-12-11T10:00:00Z', '2026-12-10')).toEqual({ kind: 'OUTSIDE_HOURS' })
    })
  })

  describe('outsideOpeningHours (shared by create sheet and drag & drop, AUT-2063)', () => {
    const tuesday = [{ weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' }]
    const tz = 'Europe/Vienna'

    it.each([
      { name: 'a 4 h window starting 16:30 that ends after closing', start: '2026-12-08T15:30:00.000Z', end: '2026-12-08T19:30:00.000Z', expected: { isClosed: false, openTime: '07:30', closeTime: '17:00' } },
      { name: 'a window inside the opening hours', start: '2026-12-08T08:00:00.000Z', end: '2026-12-08T12:00:00.000Z', expected: null },
      { name: 'a closed day', start: '2026-12-09T08:00:00.000Z', end: '2026-12-09T09:00:00.000Z', expected: { isClosed: true, openTime: null, closeTime: null } },
    ])('$name', ({ start, end, expected }) => {
      expect(outsideOpeningHours(new Date(start), new Date(end), tuesday, [], tz)).toEqual(expected)
    })
  })
})
