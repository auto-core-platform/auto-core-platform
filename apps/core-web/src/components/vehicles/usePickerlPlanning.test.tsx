import type { ReactNode } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { PickerlDueRow } from './pickerl-due-columns'
import { useFocusReturnedRow, usePickerlPlanning } from './usePickerlPlanning'

const { role } = vi.hoisted(() => ({ role: { current: 'SALES' as string } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current as 'SALES' | 'TECH') }))

const LIST = '/vehicles/pickerl-due?page=2'
const row = { id: 'v-1', hidden: null, openPickerlOrder: null } as PickerlDueRow
const intake = { id: 'wo-1', order_number: 'WO-1', is_active_site: true, scheduled_start_at: null }
const order = { ...intake, scheduled_start_at: '2027-01-08T08:00:00.000Z' }

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[LIST]}>{children}</MemoryRouter>

function renderPlanning(showOrder = vi.fn()) {
  return renderHook(() => ({ ...usePickerlPlanning(showOrder), location: useLocation() }), { wrapper })
}

describe('usePickerlPlanning (AUT-3662)', () => {
  afterEach(() => {
    cleanup()
    role.current = 'SALES'
    document.body.innerHTML = ''
  })

  it('links a row without open order to the planner, with the list as return target', () => {
    const { result } = renderPlanning()
    const href = result.current.getPlanHref(row)!

    expect(new URL(href, window.location.origin).searchParams.get('returnTo')).toBe(LIST)
  })

  it('has nothing to plan for a hidden row or a booked §57a order', () => {
    const { result } = renderPlanning()

    expect(result.current.getPlanHref({ ...row, openPickerlOrder: order })).toBeNull()
    expect(result.current.getPlanHref({ ...row, hidden: {} as never })).toBeNull()
  })

  it('plans the open §57a order that has no appointment yet', () => {
    const { result } = renderPlanning()
    const href = result.current.getPlanHref({ ...row, openPickerlOrder: intake })!

    expect(new URL(href, window.location.origin).searchParams.get('orderId')).toBe('wo-1')
  })

  it('opens the planner for an open order without appointment after "Termin vereinbart"', () => {
    const showOrder = vi.fn()
    const { result } = renderPlanning(showOrder)

    act(() => result.current.onContactSaved({ ...row, openPickerlOrder: intake }, 'APPOINTMENT_BOOKED'))

    expect(showOrder).not.toHaveBeenCalled()
    expect(result.current.location.pathname).toBe('/workshop/planner')
  })

  it('shows the order of another site instead of planning it here', () => {
    const showOrder = vi.fn()
    const { result } = renderPlanning(showOrder)
    const other = { ...intake, is_active_site: false }

    expect(result.current.getPlanHref({ ...row, openPickerlOrder: other })).toBeNull()
    result.current.onContactSaved({ ...row, openPickerlOrder: other }, 'APPOINTMENT_BOOKED')
    expect(showOrder).toHaveBeenCalledWith(other)
  })

  it('has nothing to plan without the right to create workshop orders', () => {
    role.current = 'TECH'
    const { result } = renderPlanning()

    expect(result.current.getPlanHref(row)).toBeNull()
  })

  it('shows the booked order instead of the planner after "Termin vereinbart"', () => {
    const showOrder = vi.fn()
    const { result } = renderPlanning(showOrder)

    result.current.onContactSaved({ ...row, openPickerlOrder: order }, 'APPOINTMENT_BOOKED')

    expect(showOrder).toHaveBeenCalledWith(order)
    expect(result.current.location.pathname).toBe('/vehicles/pickerl-due')
  })

  it('does nothing after other contact results', () => {
    const showOrder = vi.fn()
    const { result } = renderPlanning(showOrder)

    result.current.onContactSaved({ ...row, openPickerlOrder: order }, 'NO_ANSWER')
    result.current.onContactSaved(row, 'DECLINED')

    expect(showOrder).not.toHaveBeenCalled()
    expect(result.current.location.pathname).toBe('/vehicles/pickerl-due')
  })

  it('scrolls to the planned row once the rows are there', () => {
    const element = document.createElement('div')
    element.dataset.pickerlRow = 'v-1'
    element.scrollIntoView = vi.fn()
    document.body.append(element)
    const state = { focusVehicleId: 'v-1' }
    const { result, rerender } = renderHook(
      ({ ready }) => {
        useFocusReturnedRow(ready)
        return useLocation()
      },
      {
        initialProps: { ready: false },
        wrapper: ({ children }) => <MemoryRouter initialEntries={[{ pathname: '/vehicles/pickerl-due', state }]}>{children}</MemoryRouter>,
      },
    )
    expect(element.scrollIntoView).not.toHaveBeenCalled()

    rerender({ ready: true })

    expect(element.scrollIntoView).toHaveBeenCalledTimes(1)
    expect(result.current.state).toBeNull()
  })
})
