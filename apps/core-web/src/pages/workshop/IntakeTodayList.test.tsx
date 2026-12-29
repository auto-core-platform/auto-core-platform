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
  taken: { data: undefined as unknown, isLoading: false, isError: false },
  takenRanges: [] as string[][],
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSettings: () => ({ data: { timezone: 'Europe/Vienna' } }),
  useWorkshopIntakeDay: (from: string, to: string) => {
    mocks.takenRanges.push([from, to])
    return mocks.taken
  },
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
    mocks.taken = { data: { timezone: 'Europe/Vienna', orders: [] }, isLoading: false, isError: false }
    mocks.takenRanges = []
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

function accepted(name: string, extra: Record<string, unknown> = {}) {
  return {
    orderId: name,
    orderNumber: `WO-${name}`,
    acceptedAt: '2026-12-10T07:15:00Z',
    customer: { id: `c-${name}`, displayName: `${name} Kunde` },
    vehicle: { id: `v-${name}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `W-${name}` },
    checkInOpen: false,
    loanerCar: false,
    ...extra,
  }
}

describe('IntakeTodayList accepted and visit details (AUT-3923)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
    setPlanner([])
    mocks.byFrom = {}
    mocks.takenRanges = []
    mocks.taken = {
      data: {
        timezone: 'Europe/Vienna',
        orders: [
          accepted('Fertig'),
          accepted('Laufkunde', { acceptedAt: '2026-12-10T08:30:00Z', checkInOpen: true, loanerCar: true, reportedIssue: 'Bremsen quietschen' }),
        ],
      },
      isLoading: false,
      isError: false,
    }
  })

  it('asks for who was accepted on the Vienna day', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T23:30:00Z'))
    renderList()
    vi.useRealTimers()
    expect(mocks.takenRanges).toContainEqual(['2026-12-10T23:00:00.000Z', '2026-12-11T23:00:00.000Z'])
  })

  it('counts walk-ins, lists open check-ins first and links them to the vehicle check-in', () => {
    renderList()
    expect(screen.getByRole('heading', { name: /angenommen \(2\)|Angenommen \(2\)/ })).toBeInTheDocument()
    const rows = screen.getAllByRole('link', { name: /^\d{2}:\d{2} / })
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      '09:30 Laufkunde Kunde W-Laufkunde Bremsen quietschen Ersatzwagen Angenommen',
      '08:15 Fertig Kunde W-Fertig Angenommen',
    ])
    expect(rows[0]).toHaveTextContent('Bremsen quietschen')
    expect(rows[0]).toHaveTextContent('Ersatzwagen')
    expect(screen.getByRole('link', { name: 'Check-in offen: Laufkunde Kunde W-Laufkunde' })).toHaveAttribute('href', '/workshop/orders/Laufkunde/check-in')
    expect(screen.getAllByText('Check-in offen')).toHaveLength(1)
  })

  it('shows concern and loaner car of an expected customer', () => {
    setPlanner([{ ...booking('open', 'SCHEDULED', new Date().toISOString()), reportedIssue: 'Service fällig', loanerCar: true }])
    renderList()
    const row = screen.getByRole('button', { name: /Offen Kunde/ })
    expect(row).toHaveTextContent('Service fällig')
    expect(row).toHaveTextContent('Ersatzwagen')
  })

  it('shows the error text when the accepted orders cannot be loaded', () => {
    mocks.taken = { data: undefined, isLoading: false, isError: true }
    renderList()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})
