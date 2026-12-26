import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { IntakeTodayList } from './IntakeTodayList'

const mocks = vi.hoisted(() => ({
  role: 'SALES' as string,
  planner: { data: undefined as unknown, isLoading: false, isError: false },
  ranges: [] as string[][],
  /** Bookings by query start (`from`); anything else falls back to `planner`. */
  byFrom: {} as Record<string, unknown[]>,
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSettings: () => ({ data: { timezone: 'Europe/Vienna' } }),
  useWorkshopPlanner: (from: string, to: string) => {
    mocks.ranges.push([from, to])
    const bookings = mocks.byFrom[from]
    return bookings ? { data: { timezone: 'Europe/Vienna', bookings }, isLoading: false, isError: false } : mocks.planner
  },
}))
function booking(name: string, status: string, start: string) {
  return {
    orderId: name,
    orderNumber: `WO-${name}`,
    status,
    occupancyKind: 'BOOKING',
    scheduledStartAt: start,
    scheduledEndAt: start,
    customer: { id: `c-${name}`, displayName: `${name === 'open' ? 'Offen' : 'Angenommen'} Kunde` },
    vehicle: { id: `v-${name}`, make: 'Skoda', model: 'Octavia', plate: `W-${name}` },
  }
}

function setPlanner(bookings: unknown[]) {
  mocks.planner = { data: { timezone: 'Europe/Vienna', bookings }, isLoading: false, isError: false }
}

function renderList() {
  return render(
    <MemoryRouter>
      <IntakeTodayList search="" />
    </MemoryRouter>,
  )
}

describe('IntakeTodayList (AUT-1956)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
    setPlanner([])
    mocks.ranges = []
    mocks.byFrom = {}
  })

  it('renders nothing without planner access', () => {
    mocks.role = 'ACCOUNTING'
    const { container } = renderList()
    expect(container).toBeEmptyDOMElement()
  })

  it('queries today and the open appointments of the 7 days before (AUT-2626)', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T23:30:00Z')) // already 11 Dec in Vienna
    renderList()
    vi.useRealTimers()
    expect(mocks.ranges).toContainEqual(['2026-12-10T23:00:00.000Z', '2026-12-17T23:00:00.000Z'])
    expect(mocks.ranges).toContainEqual(['2026-12-03T23:00:00.000Z', '2026-12-10T23:00:00.000Z'])
  })

  it('lists an open appointment of yesterday as overdue and an accepted one never', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T09:00:00Z'))
    mocks.byFrom['2026-12-02T23:00:00.000Z'] = [
      booking('open', 'SCHEDULED', '2026-12-09T08:00:00Z'),
      booking('taken', 'INTAKE', '2026-12-09T09:00:00Z'),
    ]
    renderList()
    vi.useRealTimers()
    expect(screen.getByRole('heading', { name: /Überfällig \(1\)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Offen Kunde/ })).toHaveTextContent('09.12.2026')
    expect(screen.queryByText(/Angenommen Kunde/)).not.toBeInTheDocument()
  })

  it('shows the appointments of the picked day and no overdue section', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T09:00:00Z'))
    renderList()
    mocks.ranges = []
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: '12.12.2026' } })
    vi.useRealTimers()
    expect(mocks.ranges).toEqual([['2026-12-11T23:00:00.000Z', '2026-12-18T23:00:00.000Z'], ['', '']])
    expect(screen.getByRole('heading', { name: /^Erwartet \(0\)/ })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Überfällig/ })).not.toBeInTheDocument()
  })

  it('keeps the date picker while the planner fails, so another day can be tried (AUT-2626)', () => {
    mocks.planner = { data: undefined, isLoading: false, isError: true }
    renderList()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Datum' })).toBeInTheDocument()
  })
})
