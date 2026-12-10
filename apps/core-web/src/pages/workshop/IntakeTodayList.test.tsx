import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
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

function booking(id: string, status: string, start: string, name: string, plate: string) {
  return {
    orderId: id,
    orderNumber: `WO-${id}`,
    status,
    occupancyKind: 'BOOKING',
    bayId: 'b1',
    scheduledStartAt: start,
    scheduledEndAt: start,
    customer: { id: `c-${id}`, displayName: name },
    vehicle: { id: `v-${id}`, make: 'Skoda', model: 'Octavia', year: 2020, plate },
  }
}

function renderList(search = '') {
  return render(
    <MemoryRouter>
      <IntakeTodayList search={search} />
    </MemoryRouter>,
  )
}

describe('IntakeTodayList (AUT-1956)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
    mocks.planner = { data: undefined, isLoading: false, isError: false }
  })

  it('renders nothing without planner access', () => {
    mocks.role = 'ACCOUNTING'
    mocks.planner = { data: { timezone: 'Europe/Vienna', bookings: [] }, isLoading: false, isError: false }
    const { container } = renderList()
    expect(container).toBeEmptyDOMElement()
  })

  it('queries exactly today in the site zone', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T23:30:00Z')) // already 11 Dec in Vienna
    mocks.planner = { data: { bookings: [], timezone: 'Europe/Vienna' }, isLoading: false, isError: false }
    renderList()
    vi.useRealTimers()
    expect(mocks.range).toEqual(['2026-12-10T23:00:00.000Z', '2026-12-11T23:00:00.000Z'])
  })

  it('lists open and accepted appointments in their own sections and links to the right order', () => {
    mocks.planner = {
      data: {
        timezone: 'Europe/Vienna',
        bookings: [
          booking('1', 'SCHEDULED', '2099-12-10T08:00:00Z', 'Anna Muster', 'W-123'),
          booking('2', 'INTAKE', '2026-12-10T06:00:00Z', 'Bernd Beispiel', 'G-999'),
          booking('3', 'SCHEDULED', '2020-01-01T06:00:00Z', 'Clara Test', 'S-1'),
        ],
      },
      isLoading: false,
      isError: false,
    }
    renderList()
    expect(screen.getByText('Heute erwartet (2)')).toBeInTheDocument()
    expect(screen.getByText('Heute angenommen (1)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Anna Muster/ })).toHaveAttribute('href', '/workshop/orders/1/check-in')
    expect(screen.getByRole('link', { name: /Anna Muster/ })).toHaveTextContent('Erwartet')
    expect(screen.getByRole('link', { name: /Clara Test/ })).toHaveTextContent('Überfällig')
    expect(screen.getByRole('link', { name: /Bernd Beispiel/ })).toHaveTextContent('Angenommen')
    expect(screen.getByRole('link', { name: /Bernd Beispiel/ })).toHaveAttribute('href', '/workshop/orders/2')
  })

  it('narrows the list by the search text', () => {
    mocks.planner = {
      data: {
        timezone: 'Europe/Vienna',
        bookings: [
          booking('1', 'SCHEDULED', '2099-12-10T08:00:00Z', 'Anna Muster', 'W-123'),
          booking('2', 'SCHEDULED', '2099-12-10T09:00:00Z', 'Bernd Beispiel', 'G-999'),
        ],
      },
      isLoading: false,
      isError: false,
    }
    renderList('g-999')
    expect(screen.queryByText(/Anna Muster/)).toBeNull()
    expect(screen.getByText(/Bernd Beispiel/)).toBeInTheDocument()
  })

  it('shows empty sections without appointments', () => {
    mocks.planner = { data: { timezone: 'Europe/Vienna', bookings: [] }, isLoading: false, isError: false }
    renderList()
    expect(screen.getByText('Keine offenen Termine.')).toBeInTheDocument()
    expect(screen.getByText('Noch nichts angenommen.')).toBeInTheDocument()
  })

  it('shows an error message when the planner fails', () => {
    mocks.planner = { data: undefined, isLoading: false, isError: true }
    renderList()
    expect(screen.getByRole('alert')).toHaveTextContent('Termine konnten nicht geladen werden.')
  })
})
