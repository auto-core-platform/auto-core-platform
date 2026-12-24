import type { ReactNode } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { PickerlOrderExistsError, usePlannerPickerlBooking } from './usePlannerPickerlBooking'

const START = '2027-01-08T08:00:00.000Z'
const prefill = { vehicleId: 'v-1', pickerlPlan: { returnTo: '/vehicles/pickerl-due?page=2' } }

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/workshop/planner']}>{children}</MemoryRouter>

function renderBooking(current: Parameters<typeof usePlannerPickerlBooking>[0] = prefill) {
  return renderHook(() => ({ ...usePlannerPickerlBooking(current, true), location: useLocation() }), { wrapper })
}

describe('usePlannerPickerlBooking (AUT-3662)', () => {
  afterEach(() => cleanup())

  it('accepts the order booked for the requested start', () => {
    const { result } = renderBooking()

    expect(() => result.current.assertBooked({ status: 'SCHEDULED', scheduled_start_at: START }, START)).not.toThrow()
  })

  it.each([
    ['an intake order', { order_number: 'WO-9', status: 'INTAKE', scheduled_start_at: null }],
    ['another appointment', { order_number: 'WO-9', status: 'SCHEDULED', scheduled_start_at: '2027-02-01T08:00:00.000Z' }],
  ])('refuses %s returned instead of a new booking', (_name, order) => {
    const { result } = renderBooking()

    expect(() => result.current.assertBooked(order, START)).toThrow(PickerlOrderExistsError)
  })

  it('does not check other planner bookings', () => {
    const { result } = renderBooking(null)

    expect(() => result.current.assertBooked({ status: 'INTAKE' }, START)).not.toThrow()
  })

  it('goes back to the list after saving', () => {
    const { result } = renderBooking()

    act(() => result.current.leave('wo-1'))

    expect(result.current.location.pathname + result.current.location.search).toBe('/vehicles/pickerl-due?page=2')
    expect(result.current.location.state).toEqual({ focusVehicleId: 'v-1' })
  })

  it('opens the order when the planner was not entered from a list', () => {
    const { result } = renderBooking(null)

    act(() => result.current.leave('wo-1'))

    expect(result.current.location.pathname).toBe('/workshop/orders/wo-1')
  })
})
