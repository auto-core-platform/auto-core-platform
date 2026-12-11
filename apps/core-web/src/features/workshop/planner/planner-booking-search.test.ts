import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { findPlannerBookingMatches } from './planner-booking-search'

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
