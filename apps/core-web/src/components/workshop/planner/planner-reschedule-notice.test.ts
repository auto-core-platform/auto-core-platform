import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { movesCustomerAppointment } from './planner-reschedule-notice'

const customer = { id: 'c1', displayName: 'Susi Sorglos' }
const booking = plannerBooking('0010', '08:00', '09:00', { customer })

describe('movesCustomerAppointment (AUT-2078)', () => {
  it('offers the notice when the start moves to another time or date', () => {
    expect(movesCustomerAppointment(booking, '2026-08-21T10:00:00.000Z')).toBe(true)
    expect(movesCustomerAppointment(booking, '2026-08-23T08:00:00.000Z')).toBe(true)
  })

  it('offers nothing for a bay change or a longer slot on the same start', () => {
    expect(movesCustomerAppointment(booking, '2026-08-21T08:00:00.000Z')).toBe(false)
  })

  it('offers nothing without a customer, on a running order or for floor occupancy', () => {
    const later = '2026-08-21T10:00:00.000Z'
    expect(movesCustomerAppointment(plannerBooking('1', '08:00', '09:00'), later)).toBe(false)
    expect(movesCustomerAppointment({ ...booking, status: 'IN_PROGRESS' }, later)).toBe(false)
    expect(movesCustomerAppointment({ ...booking, occupancyKind: 'UNSCHEDULED_ON_FLOOR' }, later)).toBe(false)
    expect(movesCustomerAppointment(undefined, later)).toBe(false)
  })
})
