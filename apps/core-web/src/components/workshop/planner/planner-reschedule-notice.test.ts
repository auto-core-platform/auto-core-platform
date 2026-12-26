import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { movesCustomerAppointment, toldTimeChanged } from './planner-reschedule-notice'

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

describe('toldTimeChanged (AUT-4622)', () => {
  const early = plannerBooking('0011', '11:00', '12:00', { bringAt: '2026-08-21T07:30:00.000Z' })

  it('has nothing to tell when the work moves but the bring time stays', () => {
    expect(toldTimeChanged(early, { bring_at: '2026-08-21T07:30:00.000Z' })).toBe(false)
  })

  it('tells a moved bring time, and every move without an own one', () => {
    expect(toldTimeChanged(early, { bring_at: '2026-08-22T07:30:00.000Z' })).toBe(true)
    expect(toldTimeChanged(booking, { bring_at: null })).toBe(true)
    expect(toldTimeChanged(booking, undefined)).toBe(true)
  })
})
