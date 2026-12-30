import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { PlannerDayListLink } from '@/components/workshop/planner/PlannerDayListLink'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createMockPlannerBooking } from '../../../e2e/utils/mock-factories'
import PlannerDayListPage from './PlannerDayListPage'

const query = vi.hoisted(() => ({ current: {} as Record<string, unknown>, options: undefined as unknown }))

vi.mock('./hooks/useWorkshopPlannerQuery', () => ({
  useWorkshopPlannerQuery: (_viewMode: string, options: unknown) => {
    query.options = options
    return query.current
  },
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-1' } }) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [{ id: 'site-1', name: 'Standort Nord' }] }) }))

const booking = createMockPlannerBooking({
  id: 'o-1',
  orderId: 'o-1',
  bayId: 'bay-1',
  mechanicName: 'Anna Berger',
  scheduledStartAt: '2026-08-21T13:30:00.000Z',
  scheduledEndAt: '2026-08-21T16:00:00.000Z',
  customer: { id: 'c-1', displayName: 'Muster GmbH' },
  vehicle: { id: 'v-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-12345' },
  reportedIssue: 'Bremsen quietschen',
  pickupPromisedAt: '2026-08-21T15:00:00.000Z',
})

function baseQuery(overrides: Record<string, unknown> = {}) {
  return {
    anchorDate: '2026-08-21',
    plannerTimezone: 'Europe/Vienna',
    isLoading: false,
    hasLoadError: false,
    retryLoad: vi.fn(),
    bays: [{ id: 'bay-1', name: 'Bühne 1', kind: 'LIFT', sortOrder: 1, isActive: true }],
    bookings: [booking],
    unassignedOrders: [],
    unassignedTotal: 0,
    employeesAway: [{ employeeId: 'e-2', name: 'Max Huber', startOn: '2026-08-21', endOn: '2026-08-21', leaveId: 'l', dayPart: 'MORNING' }],
    ...overrides,
  }
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/workshop/planner/day-list?date=2026-08-21']}>
      <PlannerDayListPage />
      <Search />
    </MemoryRouter>,
  )
}

describe('PlannerDayListPage (AUT-4145)', () => {
  beforeEach(() => {
    query.current = baseQuery()
  })
  afterEach(cleanup)

  it('shows site, date, absentees and the eight columns of each appointment', () => {
    renderPage()

    expect(screen.getByRole('heading').textContent).toMatch(/Tagesliste · Standort Nord · Fr.*21.*2026/)
    expect(screen.getByText('Abwesend: Max Huber (Vormittag)')).toBeTruthy()
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Uhrzeit', 'Arbeitsplatz', 'Kennzeichen', 'Auto', 'Kunde', 'Anlass', 'Mechaniker', 'Abholzeit',
    ])
    const cells = within(screen.getAllByRole('row')[1]!).getAllByRole('cell').map((cell) => cell.textContent)
    expect(cells).toEqual([
      '15:30–18:00', 'Bühne 1', 'W-12345', 'VW Golf', 'Muster GmbH', 'Bremsen quietschen', 'Anna Berger', '17:00',
    ])
  })

  it('prints with the registered print button', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    renderPage()

    const button = screen.getByRole('button', { name: 'Drucken' })
    expect(button.getAttribute('data-action-id')).toBe(ENTITY_ACTION_IDS.workshopPlannerDayListPrint)
    fireEvent.click(button)

    expect(printSpy).toHaveBeenCalledTimes(1)
    printSpy.mockRestore()
  })

  it('keeps the chosen sort order in the URL', () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Nach Mechaniker' }))

    expect(screen.getByTestId('search').textContent).toContain('sort=mechanic')
    expect(screen.getByRole('button', { name: 'Nach Mechaniker' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('says that a day without appointments is empty', () => {
    query.current = baseQuery({ bookings: [], employeesAway: [] })
    renderPage()

    expect(screen.getByRole('heading').parentElement?.textContent).toContain('Abwesend: niemandKeine Termine an diesem Tag.')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('asks for every dated order without a bay and lists all of more than 20', () => {
    const unassignedOrders = Array.from({ length: 25 }, (_, index) => ({
      orderId: `n-${index}`,
      orderNumber: `WA-${index}`,
      status: 'SCHEDULED',
      scheduledStartAt: '2026-08-21T08:00:00.000Z',
      scheduledEndAt: '2026-08-21T09:00:00.000Z',
    }))
    query.current = baseQuery({ bookings: [], unassignedOrders, unassignedTotal: 25 })
    renderPage()

    expect(screen.getAllByRole('row')).toHaveLength(26)
    expect(query.options).toEqual({ allDatedUnassigned: true })
  })

  it('keeps the planned window of an overdue car next to the overdue mark', () => {
    query.current = baseQuery({
      bookings: [
        {
          ...booking,
          occupancyKind: 'OVERDUE_ON_FLOOR',
          scheduledStartAt: '2026-08-21T05:00:00.000Z',
          scheduledEndAt: '2026-08-21T16:00:00.000Z',
          plannedStartAt: '2026-08-21T06:00:00.000Z',
          overdueSince: '2026-08-21T07:00:00.000Z',
        },
      ],
    })
    renderPage()

    expect(within(screen.getAllByRole('row')[1]!).getAllByRole('cell')[0]!.textContent).toBe('08:00–09:00 · Überfällig')
  })

  it('offers retry instead of printing when loading fails', () => {
    query.current = baseQuery({ hasLoadError: true })
    renderPage()

    expect(screen.getByRole('alert').textContent).toContain('Erneut versuchen')
    expect(screen.queryByRole('button', { name: 'Drucken' })).toBeNull()
  })
})

describe('PlannerDayListLink (AUT-4145)', () => {
  afterEach(cleanup)

  it('links to the list of the shown day, in day view only', () => {
    const { rerender } = render(
      <MemoryRouter>
        <PlannerDayListLink viewMode="day" date="2026-08-21" />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Tagesliste drucken' }).getAttribute('href')).toBe(
      '/workshop/planner/day-list?date=2026-08-21',
    )

    rerender(
      <MemoryRouter>
        <PlannerDayListLink viewMode="week" date="2026-08-21" />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link')).toBeNull()
  })
})
