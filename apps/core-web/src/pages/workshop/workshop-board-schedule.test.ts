import { describe, expect, it } from 'vitest'
import {
  formatBoardCompletedAt,
  formatBoardScheduleWindow,
  getBoardPromiseDelay,
  getBoardScheduleDelay,
  isBoardOrderDueOn,
  isBoardOrderLate,
  splitOverdueDuration,
} from './workshop-board-schedule'

// 2026-12-07 10:30 Vienna (UTC+1) = 09:30Z
const NOW = Date.parse('2026-12-07T09:30:00.000Z')

describe('workshop-board-schedule', () => {
  it('flags overdue with minutes since the planned end', () => {
    const delay = getBoardScheduleDelay(
      {
        status: 'INTAKE',
        scheduledStartAt: '2026-12-07T07:00:00.000Z',
        scheduledEndAt: '2026-12-07T09:00:00.000Z',
      },
      NOW,
    )
    expect(delay).toEqual({ kind: 'overdue', minutes: 30 })
  })

  it.each(['COMPLETED', 'INVOICED'] as const)('never flags a %s order, however long ago its plan ended', (status) => {
    const delay = getBoardScheduleDelay(
      { status, scheduledStartAt: '2026-10-23T07:00:00.000Z', scheduledEndAt: '2026-10-23T09:00:00.000Z' },
      NOW,
    )
    expect(delay).toBeNull()
  })

  it('flags start missed for accepted (INTAKE) orders without end passed', () => {
    const delay = getBoardScheduleDelay(
      { status: 'INTAKE', scheduledStartAt: '2026-12-07T09:00:00.000Z', scheduledEndAt: null },
      NOW,
    )
    expect(delay).toEqual({ kind: 'startMissed' })
  })

  // AUT-3766: a planned appointment is never overdue, whatever its end or promise say.
  it.each([
    ['29 minutes after the start', '2026-12-07T09:01:00.000Z', { kind: 'startMissed' }],
    ['30 minutes after the start', '2026-12-07T09:00:00.000Z', { kind: 'noShow' }],
    ['the next day', '2026-12-06T07:00:00.000Z', { kind: 'noShow' }],
    ['before the start', '2026-12-07T10:00:00.000Z', null],
  ])('planned order %s', (_label, scheduledStartAt, expected) => {
    const order = {
      status: 'SCHEDULED' as const,
      scheduledStartAt,
      scheduledEndAt: new Date(Date.parse(scheduledStartAt) + 15 * 60_000).toISOString(),
      pickupPromisedAt: scheduledStartAt,
    }
    expect(getBoardScheduleDelay(order, NOW)).toEqual(expected)
    expect(getBoardPromiseDelay(order, NOW)).toBeNull()
    expect(isBoardOrderLate(order, NOW)).toBe(expected !== null)
  })

  it('counts overdue work in days from one full day on', () => {
    expect(splitOverdueDuration(1439)).toEqual({ unit: 'hours', count: 23 })
    expect(splitOverdueDuration(1440)).toEqual({ unit: 'days', count: 1 })
  })

  it('shows no delay for in-progress orders within window and unplanned orders', () => {
    expect(
      getBoardScheduleDelay(
        { status: 'IN_PROGRESS', scheduledStartAt: '2026-12-07T08:00:00.000Z', scheduledEndAt: '2026-12-07T11:00:00.000Z' },
        NOW,
      ),
    ).toBeNull()
    expect(
      getBoardScheduleDelay({ status: 'SCHEDULED', scheduledStartAt: null, scheduledEndAt: null }, NOW),
    ).toBeNull()
  })

  it('formats the window in Vienna time, with date on other days', () => {
    const today = { status: 'INTAKE' as const, scheduledStartAt: '2026-12-07T07:00:00.000Z', scheduledEndAt: '2026-12-07T09:00:00.000Z' }
    expect(formatBoardScheduleWindow(today, NOW)).toBe('08:00–10:00')
    expect(
      formatBoardScheduleWindow({ ...today, scheduledStartAt: '2026-12-08T07:00:00.000Z', scheduledEndAt: null }, NOW),
    ).toBe('08.12. 08:00')
    expect(formatBoardScheduleWindow({ ...today, scheduledStartAt: null }, NOW)).toBeNull()
    expect(
      formatBoardScheduleWindow({ ...today, scheduledEndAt: '2026-12-08T08:00:00.000Z' }, NOW),
    ).toBe('08:00–08.12. 09:00')
  })

  it('splits long overdue durations', () => {
    expect(splitOverdueDuration(35)).toEqual({ unit: 'minutes', count: 35 })
    expect(splitOverdueDuration(125)).toEqual({ unit: 'hours', count: 2 })
    expect(splitOverdueDuration(3000)).toEqual({ unit: 'days', count: 2 })
  })

  it.each([
    ['today', '2026-12-07T07:05:00.000Z', { day: null, time: '08:05' }],
    ['yesterday', '2026-12-06T13:30:00.000Z', { day: '06.12.', time: '14:30' }],
    ['invalid date', 'not-a-date', null],
  ])('formatBoardCompletedAt: %s', (_label, iso, expected) => {
    expect(formatBoardCompletedAt(iso, NOW)).toEqual(expected)
  })
})

describe('promised pickup (AUT-3739)', () => {
  const passed = '2026-12-07T08:00:00.000Z' // 90 min before NOW
  const unplanned = { status: 'INTAKE' as const, scheduledStartAt: null, scheduledEndAt: null }

  it('counts an unfinished order with a passed promise as late', () => {
    expect(getBoardPromiseDelay({ status: 'INTAKE', pickupPromisedAt: passed }, NOW)).toBe(90)
    expect(isBoardOrderLate({ ...unplanned, pickupPromisedAt: passed }, NOW)).toBe(true)
  })

  it('is not late while the promise is ahead or missing', () => {
    expect(isBoardOrderLate({ ...unplanned, pickupPromisedAt: '2026-12-07T15:00:00.000Z' }, NOW)).toBe(false)
    expect(isBoardOrderLate({ ...unplanned, pickupPromisedAt: null }, NOW)).toBe(false)
  })

  it.each(['COMPLETED', 'INVOICED'] as const)('never flags a finished (%s) car', (status) => {
    const order = { status, scheduledStartAt: passed, scheduledEndAt: passed, pickupPromisedAt: passed }
    expect(getBoardScheduleDelay(order, NOW)).toBeNull()
    expect(getBoardPromiseDelay(order, NOW)).toBeNull()
    expect(isBoardOrderLate(order, NOW)).toBe(false)
  })
})

describe('due today (AUT-3768)', () => {
  const unplanned = { status: 'INTAKE' as const, scheduledEndAt: null, pickupPromisedAt: null }

  it.each(['pickupPromisedAt', 'scheduledEndAt'] as const)('counts %s on the day, by the Vienna date', (field) => {
    // 23:30 UTC on the 6th is 00:30 on the 7th in Vienna.
    expect(isBoardOrderDueOn({ ...unplanned, [field]: '2026-12-06T23:30:00.000Z' }, '2026-12-07')).toBe(true)
    expect(isBoardOrderDueOn({ ...unplanned, [field]: '2026-12-07T23:30:00.000Z' }, '2026-12-07')).toBe(false)
  })

  it('ignores unplanned and finished orders', () => {
    expect(isBoardOrderDueOn(unplanned, '2026-12-07')).toBe(false)
    const done = { ...unplanned, status: 'COMPLETED' as const, scheduledEndAt: '2026-12-07T08:00:00.000Z' }
    expect(isBoardOrderDueOn(done, '2026-12-07')).toBe(false)
  })
})
