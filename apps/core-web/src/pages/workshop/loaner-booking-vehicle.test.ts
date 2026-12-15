import { describe, expect, it } from 'vitest'
import type { LoanerAvailabilityResponse, LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { bookingVehicleLabel, checkBookingVehicle, freeAlternatives, isBookingVehicleBlocked } from './loaner-booking-vehicle'

const vehicle = (id: string, plate: string) =>
  ({ id, displayName: `Wagen ${id}`, status: 'AVAILABLE', vehicle: { make: 'Renault', model: 'Captur', year: 2024, plate } }) as unknown as LoanerVehicle

const window = { from: new Date('2026-12-15T07:00:00Z'), to: new Date('2026-12-15T16:00:00Z') }
const availability = (items: Array<{ id: string; available: boolean }>) =>
  ({
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    asOf: '2026-12-14T10:00:00Z',
    data: items.map((item) => ({ vehicle: vehicle(item.id, 'W-1'), available: item.available })),
  }) as unknown as LoanerAvailabilityResponse
const booking = (patch: Partial<LoanerBooking>) =>
  ({ loanerVehicleId: 'a', status: 'RESERVED', plannedFrom: '2026-12-15T06:00:00Z', plannedTo: '2026-12-15T17:00:00Z', ...patch }) as LoanerBooking

describe('loaner booking vehicle check', () => {
  it('names the vehicle with make, model and plate, else the fallback', () => {
    expect(bookingVehicleLabel([vehicle('a', 'W-ERS3UA')], 'a')).toBe('2024 Renault Captur · W-ERS3UA')
    expect(bookingVehicleLabel([], 'a', 'Fallback')).toBe('Fallback')
  })

  it('is free, reserved, overdue or unknown depending on the availability answer', () => {
    const free = checkBookingVehicle('a', { data: availability([{ id: 'a', available: true }]), loading: false, bookings: [], window })
    expect(free.kind).toBe('free')
    const taken = availability([{ id: 'a', available: false }])
    const reserved = checkBookingVehicle('a', { data: taken, loading: false, bookings: [booking({})], window })
    expect(reserved.kind).toBe('reserved')
    const overdue = checkBookingVehicle('a', {
      data: taken,
      loading: false,
      bookings: [booking({ status: 'HANDED_OVER', plannedFrom: '2026-12-10T06:00:00Z', plannedTo: '2026-12-12T17:00:00Z' })],
      window,
    })
    expect(overdue.kind).toBe('overdue')
    expect(checkBookingVehicle('a', { data: undefined, loading: true, bookings: [], window }).kind).toBe('checking')
    expect(checkBookingVehicle('a', { data: undefined, loading: false, bookings: [], window }).kind).toBe('unknown')
    expect(checkBookingVehicle('zzz', { data: taken, loading: false, bookings: [], window }).kind).toBe('unknown')
  })

  it('only blocks on a known conflict and lists the other free vehicles', () => {
    expect(['reserved', 'overdue', 'maintenance', 'busy'].every((kind) => isBookingVehicleBlocked(kind as never))).toBe(true)
    expect(['free', 'checking', 'unknown'].some((kind) => isBookingVehicleBlocked(kind as never))).toBe(false)
    const data = availability([{ id: 'a', available: false }, { id: 'b', available: true }, { id: 'c', available: false }])
    expect(freeAlternatives(data, 'a').map((v) => v.id)).toEqual(['b'])
  })
})
