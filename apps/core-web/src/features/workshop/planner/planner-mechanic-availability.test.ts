import { describe, expect, it } from 'vitest'
import { buildPlannerMechanicOptions } from './planner-mechanic-availability'

const openings = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  isClosed: false,
  openTime: '08:00',
  closeTime: '16:00',
}))
const mechanics = [
  { id: 'm-away', name: 'Florian' },
  { id: 'm-busy', name: 'Lukas' },
  { id: 'm-free', name: 'Grok' },
]
// 2026-12-07 is a Monday; Vienna is UTC+1 in December.
const base = {
  mechanics,
  openings,
  holidays: [],
  timezone: 'Europe/Vienna',
  date: '2026-12-07',
  slot: { startAt: '2026-12-07T13:00:00Z', endAt: '2026-12-07T15:00:00Z' },
}
const booking = (id: string, mechanicId: string, start: string, end: string) => ({
  orderId: id,
  mechanicId,
  scheduledStartAt: `2026-12-07T${start}:00Z`,
  scheduledEndAt: `2026-12-07T${end}:00Z`,
})

describe('buildPlannerMechanicOptions', () => {
  it('marks an absent mechanic and subtracts booked time from the opening hours', () => {
    const options = buildPlannerMechanicOptions({
      ...base,
      employeesAway: [
        { employeeId: 'm-away', name: 'Florian', startOn: '2026-12-07', endOn: '2026-12-08', leaveId: 'l1' },
      ],
      bookings: [booking('o1', 'm-busy', '07:00', '09:00'), booking('o2', 'm-busy', '08:00', '10:00')],
    })

    expect(options.find((o) => o.id === 'm-away')?.away).toBe(true)
    // 07:00–10:00Z merged = 3 h booked of 8 h
    expect(options.find((o) => o.id === 'm-busy')).toMatchObject({ away: false, orderCount: 2, remainingMinutes: 300 })
    expect(options.find((o) => o.id === 'm-free')).toMatchObject({ orderCount: 0, remainingMinutes: 480 })
  })

  // Noon in Vienna is 11:00Z; the opening window is 07:00–15:00Z.
  it.each([
    ['an afternoon order', '13:00', '15:00', false, 120],
    ['a morning order', '08:00', '10:00', true, 240],
  ])('handles a morning leave for %s', (_name, start, end, away, remainingMinutes) => {
    const options = buildPlannerMechanicOptions({
      ...base,
      slot: { startAt: `2026-12-07T${start}:00Z`, endAt: `2026-12-07T${end}:00Z` },
      employeesAway: [
        { employeeId: 'm-busy', name: 'Lukas', startOn: '2026-12-07', endOn: '2026-12-07', leaveId: 'l1', dayPart: 'MORNING' },
      ],
      bookings: [booking('o1', 'm-busy', start, end)],
    })

    expect(options.find((o) => o.id === 'm-busy')).toMatchObject({ away, remainingMinutes })
  })

  it('ignores leave that ended before the day and bookings of other days', () => {
    const options = buildPlannerMechanicOptions({
      ...base,
      employeesAway: [
        { employeeId: 'm-away', name: 'Florian', startOn: '2026-12-01', endOn: '2026-12-06', leaveId: 'l1' },
      ],
      bookings: [{ ...booking('o1', 'm-busy', '07:00', '09:00'), scheduledStartAt: '2026-12-08T07:00:00Z' }],
    })

    expect(options.every((o) => !o.away && o.orderCount === 0)).toBe(true)
  })

  it('has no remaining time on a closed day', () => {
    const options = buildPlannerMechanicOptions({ ...base, openings: [], employeesAway: [], bookings: [] })

    expect(options[0].remainingMinutes).toBeNull()
  })
})
