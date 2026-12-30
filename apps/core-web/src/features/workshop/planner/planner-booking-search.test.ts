import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { findPlannerBookingMatches, plannerSearchHitTime } from './planner-booking-search'

const huber = plannerBooking('0001', '10:00', '11:00', { customer: { id: 'c1', displayName: 'Johanna Huber' } })
const meier = plannerBooking('0002', '08:00', '09:00', { customer: { id: 'c2', displayName: 'Karl Meier' } })

describe('findPlannerBookingMatches', () => {
  it('finds by customer, plate and order number, earliest first', () => {
    expect(findPlannerBookingMatches([huber, meier], 'huber').map((b) => b.orderId)).toEqual(['0001'])
    expect(findPlannerBookingMatches([huber, meier], 'w-0002a').map((b) => b.orderId)).toEqual(['0002'])
    expect(findPlannerBookingMatches([huber, meier], 'WO-2026').map((b) => b.orderId)).toEqual(['0002', '0001'])
  })

  it('returns nothing for a blank or unknown query', () => {
    expect(findPlannerBookingMatches([huber], '  ')).toEqual([])
    expect(findPlannerBookingMatches([huber], 'zzz')).toEqual([])
  })
})

describe('findPlannerBookingMatches beyond name and plate (AUT-4142)', () => {
  const winkler = plannerBooking('0003', '09:00', '10:00', {
    vehicle: { id: 'v3', make: 'Opel', model: 'Astra', year: 2021 },
    reportedIssue: 'Bremsen quietschen',
  })

  it('finds by make, model and reason', () => {
    for (const query of ['opel', 'astra', 'opel astra', 'bremsen']) {
      expect(findPlannerBookingMatches([huber, winkler], query).map((b) => b.orderId)).toEqual(['0003'])
    }
  })

  it('adds what the server matched, such as a phone number', () => {
    expect(findPlannerBookingMatches([huber, winkler], '0664 1234567', ['0001']).map((b) => b.orderId)).toEqual(['0001'])
  })
})

describe('plannerSearchHitTime', () => {
  const now = new Date('2026-03-10T12:00:00Z')

  it('shows weekday, date and site time, with the year only for another year', () => {
    expect(plannerSearchHitTime('2026-01-12T07:00:00Z', 'Europe/Vienna', 'de', now)).toBe('Mo., 12.01., 08:00')
    expect(plannerSearchHitTime('2025-01-13T07:00:00Z', 'Europe/Vienna', 'de', now)).toBe('Mo., 13.01.2025, 08:00')
  })
})
