// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { bookingDayPart } from './planner-multiday'

const tz = 'Europe/Vienna'
const multi = { scheduledStartAt: '2026-12-10T10:00:00Z', scheduledEndAt: '2026-12-12T10:00:00Z' }

describe('bookingDayPart (AUT-2411)', () => {
  it('numbers the days of a multi-day booking', () => {
    expect(['2026-12-10', '2026-12-11', '2026-12-12'].map((d) => bookingDayPart(multi, d, tz))).toEqual([
      { index: 1, count: 3, startsToday: true, endsToday: false },
      { index: 2, count: 3, startsToday: false, endsToday: false },
      { index: 3, count: 3, startsToday: false, endsToday: true },
    ])
  })

  it('returns null for single-day bookings and untouched dates', () => {
    const single = { scheduledStartAt: '2026-12-10T08:00:00Z', scheduledEndAt: '2026-12-10T09:00:00Z' }
    expect(bookingDayPart(single, '2026-12-10', tz)).toBeNull()
    expect(bookingDayPart(multi, '2026-12-13', tz)).toBeNull()
  })

  it('does not count an end exactly at local midnight as an extra day', () => {
    const toMidnight = { scheduledStartAt: '2026-12-10T10:00:00Z', scheduledEndAt: '2026-12-10T23:00:00Z' }
    expect(bookingDayPart(toMidnight, '2026-12-10', tz)).toBeNull()
  })
})
