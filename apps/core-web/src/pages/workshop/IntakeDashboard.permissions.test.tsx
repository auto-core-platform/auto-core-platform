import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { IntakeDashboard } from './IntakeDashboard'

const EMPTY = { vehicles: [], customers: [] }
const WITH_CUSTOMER = {
  vehicles: [
    { id: 'v1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'VIN1', plate: 'W-1', customer: { id: 'c1', first_name: 'Anna', last_name: 'Muster' } },
  ],
  customers: [
    { id: 'c1', first_name: 'Anna', last_name: 'Muster', email: 'a@example.com', vehicles: [{ id: 'v2', make: 'VW', model: 'Golf', plate: 'W-2' }] },
  ],
}

const activeOrder = (status: string, id = 'wo-1') => ({
  id, order_number: 'WO-2026-0001', status, scheduled_start_at: null, updated_at: '2026-12-10T06:12:00.000Z',
})
const withOrder = (order: unknown) => ({
  vehicles: [{ ...WITH_CUSTOMER.vehicles[0], active_order: order, active_orders: order ? [order] : [] }],
  customers: [{ ...WITH_CUSTOMER.customers[0], vehicles: [{ ...WITH_CUSTOMER.customers[0].vehicles[0], active_order: order, active_orders: order ? [order] : [] }] }],
})

const mocks = vi.hoisted(() => ({ role: 'SALES' as string, result: null as unknown, overdue: new Map<string, { customer_id: string, as_of: string | null }>() }))

vi.mock('@/components/customers/use-overdue-customers', () => ({ useOverdueCustomers: () => mocks.overdue }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('./use-intake-dashboard-prefill', () => ({ useIntakeDashboardPrefill: () => ({ ownerlessVehicle: null }) }))
vi.mock('@tanstack/react-query', async (importOriginal) => ({ ...(await importOriginal<typeof import('@tanstack/react-query')>()), useQueryClient: () => ({ invalidateQueries: vi.fn() }) }))
vi.mock('@/api/vehicles', () => ({ useUpdateVehicle: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSearch: () => ({ isLoading: false, data: { data: mocks.result } }),
}))
vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({ WorkshopOrderIntakeDialog: () => null }))
vi.mock('./IntakeTodayList', () => ({ IntakeTodayList: () => null }))

async function search(term: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: term } })
  await screen.findByRole('textbox')
  await vi.waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(term))
}

describe('IntakeDashboard permissions (AUT-1959)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
    mocks.result = EMPTY
    vi.useRealTimers()
  })

  it.each(['SALES', 'ADMIN'])('shows every create action for %s', async (role) => {
    mocks.role = role
    mocks.result = EMPTY
    const { unmount } = render(<IntakeDashboard />)
    expect(screen.getByRole('button', { name: 'Schnellanlage' })).toBeInTheDocument()
    await search('zzzz')
    expect(await screen.findByRole('button', { name: 'Neues Fahrzeug anlegen' })).toBeInTheDocument()
    unmount()
    mocks.result = WITH_CUSTOMER
    render(<IntakeDashboard />)
    expect(screen.getByRole('button', { name: /Annehmen/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Service' })).toBeInTheDocument()
  })

  it('hides every create action for ACCOUNTING, also the empty state and the customer rows', async () => {
    mocks.role = 'ACCOUNTING'
    mocks.result = EMPTY
    const { unmount } = render(<IntakeDashboard />)
    await search('zzzz')
    expect(await screen.findByText('Keine Treffer.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Neues Fahrzeug anlegen' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Schnellanlage' })).toBeNull()
    unmount()
    mocks.result = WITH_CUSTOMER
    render(<IntakeDashboard />)
    expect(screen.getByText('Anna Muster')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Service' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Annehmen/ })).toBeNull()
  })

  describe('active order actions (AUT-1954)', () => {
    const renderWithRouter = () => render(<MemoryRouter><IntakeDashboard /></MemoryRouter>)

    it.each([
      ['SCHEDULED', 'button', 'Termin annehmen'],
      ['INTAKE', 'link', 'Auftrag öffnen'],
      ['IN_PROGRESS', 'link', 'Auftrag öffnen'],
    ] as const)('shows the main action for a %s order on both cards', (status, role, name) => {
      mocks.result = withOrder(activeOrder(status, 'wo-7'))
      renderWithRouter()
      const actions = screen.getAllByRole(role, { name })
      expect(actions).toHaveLength(2)
      if (role === 'link') expect(actions[0]).toHaveAttribute('href', '/workshop/orders/wo-7')
      expect(screen.queryByRole('button', { name: /Annehmen/ })).toBeNull()
      expect(screen.getAllByTestId('intake-active-order')).toHaveLength(2)
    })

    it('keeps the plain service actions and no order line without an order', () => {
      mocks.result = withOrder(null)
      renderWithRouter()
      expect(screen.queryByTestId('intake-active-order')).toBeNull()
      expect(screen.getByRole('button', { name: /Annehmen/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Service' })).toBeInTheDocument()
    })

    it('shows the order link for a vehicle without holder but not an idle start (AUT-1963)', () => {
      const ownerless = (order: unknown) => ({ vehicles: [{ ...WITH_CUSTOMER.vehicles[0], customer: null, active_order: order, active_orders: order ? [order] : [] }], customers: [] })
      mocks.result = ownerless(activeOrder('IN_PROGRESS'))
      const { unmount } = renderWithRouter()
      expect(screen.getByRole('link', { name: 'Auftrag öffnen' })).toBeInTheDocument()
      unmount()
      mocks.result = ownerless(null)
      renderWithRouter()
      expect(screen.getByText('Kein Halter hinterlegt')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Annehmen/ })).toBeNull()
    })

    it('lets a read-only role open the order but not accept an appointment', () => {
      mocks.role = 'ACCOUNTING'
      mocks.result = withOrder(activeOrder('INTAKE'))
      const { unmount } = renderWithRouter()
      expect(screen.getAllByRole('link', { name: 'Auftrag öffnen' })).toHaveLength(2)
      unmount()
      mocks.result = withOrder(activeOrder('SCHEDULED'))
      renderWithRouter()
      expect(screen.queryByRole('button', { name: 'Termin annehmen' })).toBeNull()
    })
  })
})

describe('IntakeDashboard payment hint (AUT-2981)', () => {
  it('dates the hint on the vehicle and customer hit of a customer with overdue legacy items', async () => {
    mocks.role = 'SALES'
    mocks.result = WITH_CUSTOMER
    mocks.overdue = new Map([['c1', { customer_id: 'c1', as_of: '2026-07-22' }]])
    render(<IntakeDashboard />)
    const hints = await screen.findAllByTestId('overdue-invoices-hint')
    expect(hints).toHaveLength(2)
    for (const hint of hints) expect(hint).toHaveTextContent('Vorsystem-Stand 22. Juli 2026')
    mocks.overdue = new Map()
  })
})
