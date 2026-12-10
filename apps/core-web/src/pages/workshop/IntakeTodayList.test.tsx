import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { IntakeTodayList } from './IntakeTodayList'

const mocks = vi.hoisted(() => ({
  role: 'SALES' as string,
  planner: { data: undefined as unknown, isLoading: false, isError: false },
  range: [] as string[],
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSettings: () => ({ data: { timezone: 'Europe/Vienna' } }),
  useWorkshopPlanner: (from: string, to: string) => {
    mocks.range = [from, to]
    return mocks.planner
  },
}))
vi.mock('@/components/workshop/StartServiceDialog', () => ({
  StartServiceDialog: (props: { customerId: string; vehicleId: string; onCreated?: (order: { id: string }) => void }) => (
    <button onClick={() => props.onCreated?.({ id: 'promoted-1' })}>
      dialog {props.customerId} {props.vehicleId}
    </button>
  ),
}))

function setPlanner(bookings: unknown[]) {
  mocks.planner = { data: { timezone: 'Europe/Vienna', bookings }, isLoading: false, isError: false }
}

function renderList() {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<IntakeTodayList search="" />} />
        <Route path="/workshop/orders/:id/check-in" element={<div>check-in page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('IntakeTodayList (AUT-1956)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
    setPlanner([])
  })

  it('renders nothing without planner access', () => {
    mocks.role = 'ACCOUNTING'
    const { container } = renderList()
    expect(container).toBeEmptyDOMElement()
  })

  it('queries exactly today in the site zone', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T23:30:00Z')) // already 11 Dec in Vienna
    renderList()
    vi.useRealTimers()
    expect(mocks.range).toEqual(['2026-12-10T23:00:00.000Z', '2026-12-11T23:00:00.000Z'])
  })

  it('accepts an open appointment through the service dialog and then opens its check-in', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T07:30:00Z'))
    const start = '2026-12-10T10:00:00Z'
    setPlanner([plannerBooking('1', '00:00', '01:00', {
      scheduledStartAt: start,
      scheduledEndAt: start,
      customer: { id: 'cus-1', displayName: 'Anna Muster' },
    })])
    renderList()
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: /Anna Muster/ }))
    fireEvent.click(screen.getByRole('button', { name: 'dialog cus-1 vehicle-1' }))
    expect(screen.getByText('check-in page')).toBeInTheDocument()
  })
})
