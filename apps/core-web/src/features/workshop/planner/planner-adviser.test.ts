import { describe, expect, it } from 'vitest'

import type { PlannerBooking } from '@/api/workshop'
import { countFocusedBookings, intersectFocus, parsePlannerAdviser } from './planner-adviser'

const ID = '11111111-1111-4111-8111-111111111111'
const booking = (orderId: string, from: string, to: string) =>
  ({ orderId, scheduledStartAt: from, scheduledEndAt: to }) as PlannerBooking

describe('planner service advisor filter (AUT-4906)', () => {
  it('reads only values the API accepts from the URL', () => {
    expect(['me', 'none', ID].map(parsePlannerAdviser)).toEqual(['me', 'none', ID])
    expect([null, '', 'x', `${ID},none`].map(parsePlannerAdviser)).toEqual([undefined, undefined, undefined, undefined])
  })

  it('keeps an empty match apart from a filter that is off', () => {
    const a = new Set(['1', '2'])
    expect(intersectFocus(null, null)).toBeNull()
    expect(intersectFocus(a, null)).toBe(a)
    expect(intersectFocus(new Set(), null)).toEqual(new Set())
    expect(intersectFocus(a, new Set(['2', '3']))).toEqual(new Set(['2']))
  })

  it('counts the matching appointments on the days on screen', () => {
    const bookings = [
      booking('1', '2027-01-11T08:00:00.000Z', '2027-01-11T09:00:00.000Z'),
      booking('2', '2027-01-12T08:00:00.000Z', '2027-01-12T09:00:00.000Z'),
      // Starts at 00:30 of the 12th in Vienna, which is still the 11th in UTC.
      booking('3', '2027-01-11T23:30:00.000Z', '2027-01-12T00:30:00.000Z'),
    ]
    const count = (dates: string[]) => countFocusedBookings(bookings, new Set(['1', '3']), dates, 'Europe/Vienna')
    expect(count(['2027-01-11'])).toBe(1)
    expect(count(['2027-01-12'])).toBe(1)
    expect(count(['2027-01-11', '2027-01-12'])).toBe(2)
  })
})
