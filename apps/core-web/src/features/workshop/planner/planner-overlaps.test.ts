import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { countMechanicOverlaps, firstMechanicOverlap } from './planner-overlaps'

const warning = (orderId: string) => ({
  type: 'MECHANIC_OVERLAP' as const,
  orderId,
  orderNumber: `WO-2026-${orderId}`,
  mechanicName: 'Lukas Hofer',
})

describe('planner-overlaps', () => {
  it('WHEN two bookings flag each other THEN they count as one overlap', () => {
    const a = { ...plannerBooking('0012', '13:00', '15:00'), warnings: [warning('0014')] }
    const b = { ...plannerBooking('0014', '13:30', '16:00'), warnings: [warning('0012')] }

    expect(countMechanicOverlaps([a, b, plannerBooking('0020', '08:00', '09:00')])).toBe(1)
    expect(firstMechanicOverlap([b, a])?.orderId).toBe('0012')
  })

  it('WHEN no booking carries a warning THEN there is no overlap', () => {
    const bookings = [plannerBooking('0001', '08:00', '09:00')]

    expect(countMechanicOverlaps(bookings)).toBe(0)
    expect(firstMechanicOverlap(bookings)).toBeNull()
  })
})
