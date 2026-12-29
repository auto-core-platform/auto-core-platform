import { describe, expect, it } from 'vitest'

import type { LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { toLocalDateTimeInput } from './loaner-datetime'
import {
  dayPeriod,
  fleetPeriodPhase,
  fleetQuickPeriod,
  matchesFleetState,
  parseFleetState,
  sortFreeFirst,
  weekBars,
  weekDays,
} from './loaner-fleet-finder'

// A fixed injected clock: every date below is relative to it.
const NOW = new Date(2030, 5, 10, 10, 7)
const at = (dayOffset: number, hour: number, minute = 0) => new Date(2030, 5, 10 + dayOffset, hour, minute)
const input = (date: Date) => toLocalDateTimeInput(date.toISOString())

const vehicle = (over: Partial<LoanerVehicle> = {}) =>
  ({ id: 'v1', status: 'AVAILABLE', active: true, ...over }) as LoanerVehicle

const booking = (status: 'RESERVED' | 'HANDED_OVER', from: Date, to: Date) =>
  ({
    id: `${status}-${from.getTime()}`,
    loanerVehicleId: 'v1',
    status,
    plannedFrom: from.toISOString(),
    plannedTo: to.toISOString(),
  }) as LoanerBooking

describe('quick periods', () => {
  it('today runs from the next quarter hour to closing time', () => {
    expect(fleetQuickPeriod('today', NOW)).toEqual({ from: input(at(0, 10, 15)), to: input(at(0, 18)) })
  })
  it('tomorrow covers the opening hours', () => {
    expect(fleetQuickPeriod('tomorrow', NOW)).toEqual({ from: input(at(1, 8)), to: input(at(1, 18)) })
  })
  it('2 days runs from now to closing time the day after tomorrow', () => {
    expect(fleetQuickPeriod('twoDays', NOW)).toEqual({ from: input(at(0, 10, 15)), to: input(at(2, 18)) })
  })
  it('today with less than an hour left runs until the next closing time', () => {
    expect(fleetQuickPeriod('today', at(0, 17, 30)).to).toBe(input(at(1, 18)))
  })
})

describe('period phase', () => {
  it('is none while half filled, invalid when the end is not after the start, else valid', () => {
    expect(fleetPeriodPhase({ from: input(NOW), to: '' })).toBe('none')
    expect(fleetPeriodPhase({ from: input(at(1, 8)), to: input(at(0, 8)) })).toBe('invalid')
    expect(fleetPeriodPhase({ from: input(at(0, 8)), to: input(at(1, 8)) })).toBe('valid')
  })
})

describe('status filter', () => {
  const loan = booking('HANDED_OVER', at(-1, 8), at(1, 18))
  const lateLoan = booking('HANDED_OVER', at(-3, 8), at(-1, 18))
  const reservedNow = booking('RESERVED', at(0, 9), at(0, 17))
  const reservedLater = booking('RESERVED', at(1, 9), at(1, 17))

  it('reads only known values from the URL', () => {
    expect(parseFleetState('overdue')).toBe('overdue')
    expect(parseFleetState('nonsense')).toBeNull()
    expect(parseFleetState(null)).toBeNull()
  })
  it('free without a period means free right now', () => {
    expect(matchesFleetState('free', vehicle(), [reservedLater], null, NOW)).toBe(true)
    expect(matchesFleetState('free', vehicle(), [reservedNow], null, NOW)).toBe(false)
    expect(matchesFleetState('free', vehicle(), [loan], null, NOW)).toBe(false)
    expect(matchesFleetState('free', vehicle({ status: 'MAINTENANCE' }), [], null, NOW)).toBe(false)
    expect(matchesFleetState('free', vehicle({ status: 'ON_LOAN' }), [], null, NOW)).toBe(false)
  })
  it('free with a period follows the availability answer', () => {
    expect(matchesFleetState('free', vehicle(), [loan], new Set(['v1']), NOW)).toBe(true)
    expect(matchesFleetState('free', vehicle(), [], new Set(), NOW)).toBe(false)
  })
  it('tells with customer, overdue and workshop apart', () => {
    expect(matchesFleetState('loaned', vehicle(), [loan], null, NOW)).toBe(true)
    expect(matchesFleetState('overdue', vehicle(), [loan], null, NOW)).toBe(false)
    expect(matchesFleetState('overdue', vehicle(), [lateLoan], null, NOW)).toBe(true)
    expect(matchesFleetState('loaned', vehicle(), [reservedNow], null, NOW)).toBe(false)
    expect(matchesFleetState('workshop', vehicle({ status: 'MAINTENANCE' }), [], null, NOW)).toBe(true)
    expect(matchesFleetState('workshop', vehicle(), [], null, NOW)).toBe(false)
  })
  it('sorts free vehicles first and keeps the order within each group', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
    expect(sortFreeFirst(rows, new Set(['b', 'd'])).map((row) => row.id)).toEqual(['b', 'd', 'a', 'c'])
  })
})

describe('week', () => {
  const days = weekDays('', NOW)

  it('covers seven days from today, or from the start of the searched period', () => {
    expect(days).toHaveLength(7)
    expect(days[0]).toEqual(at(0, 0))
    expect(weekDays(input(at(3, 9)), NOW)[0]).toEqual(at(3, 0))
  })
  it('places one bar per booking over the days it touches', () => {
    const bars = weekBars([booking('RESERVED', at(2, 9), at(4, 12)), booking('RESERVED', at(20, 9), at(21, 12))], 'v1', days, NOW)
    expect(bars.map(({ first, last, overdue }) => ({ first, last, overdue }))).toEqual([{ first: 2, last: 4, overdue: false }])
  })
  it('keeps an overdue car blocked for the whole week', () => {
    const [bar] = weekBars([booking('HANDED_OVER', at(-3, 8), at(-1, 18))], 'v1', days, NOW)
    expect(bar).toMatchObject({ first: 0, last: 6, overdue: true })
  })
  it('offers a day from now until closing, and nothing once the day is over', () => {
    expect(dayPeriod(days[0], NOW)).toEqual({ from: input(at(0, 10, 15)), to: input(at(0, 18)) })
    expect(dayPeriod(days[1], NOW)).toEqual({ from: input(at(1, 8)), to: input(at(1, 18)) })
    expect(dayPeriod(days[0], at(0, 18, 30))).toBeNull()
  })
})

describe('open workshop order (AUT-3996)', () => {
  it('WHEN an open order occupies the car now THEN it is not free', () => {
    expect(matchesFleetState('free', { ...vehicle(), openOrderNumber: 'WA-1' }, [], null, NOW)).toBe(false)
  })
})
