import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { IntakeDashboard } from './IntakeDashboard'

const SCHEDULED = {
  id: 'wo-1', order_number: 'WO-2026-0001', status: 'SCHEDULED',
  scheduled_start_at: '2026-12-07T07:00:00.000Z', updated_at: '2026-12-01T07:00:00.000Z',
}
const INTAKE = {
  id: 'wo-9', order_number: 'WO-2026-0009', status: 'INTAKE',
  scheduled_start_at: null, updated_at: '2026-12-10T06:12:00.000Z',
}
const owner = { id: 'c1', first_name: 'Anna', last_name: 'Huber' }
const vehicle = (id: string, plate: string, active_order: unknown) => ({
  id, year: 2020, make: 'VW', model: id, vin: `VIN-${id}`, plate, customer: owner, active_order,
})

const mocks = vi.hoisted(() => ({ role: 'SALES' as string, result: null as unknown, started: [] as unknown[] }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('./use-intake-dashboard-prefill', () => ({ useIntakeDashboardPrefill: () => undefined }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSearch: () => ({ isLoading: false, data: { data: mocks.result } }),
}))
vi.mock('@/components/workshop/QuickRegisterDialog', () => ({ QuickRegisterDialog: () => null }))
vi.mock('@/components/workshop/StartServiceDialog', () => ({
  StartServiceDialog: (props: { vehicleId: string }) => <div data-testid="start-dialog">{props.vehicleId}</div>,
}))

function renderPage() {
  return render(
    <MemoryRouter>
      <IntakeDashboard />
    </MemoryRouter>,
  )
}

describe('IntakeDashboard active order (AUT-1954)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
    mocks.result = {
      vehicles: [vehicle('Golf', 'W-123UA', SCHEDULED), vehicle('Fabia', 'W-3301UA', INTAKE), vehicle('Polo', 'W-5', null)],
      customers: [{ ...owner, email: 'h@example.com', vehicles: [vehicle('Golf', 'W-123UA', SCHEDULED), vehicle('Fabia', 'W-3301UA', INTAKE), vehicle('Polo', 'W-5', null)] }],
    }
  })

  it('shows number, translated status and time per vehicle on vehicle and customer cards', () => {
    renderPage()
    const lines = screen.getAllByTestId('intake-active-order')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toHaveTextContent(/^Termin 07\.12\.2026, \d{2}:\d{2} · WO-2026-0001$/)
    expect(lines[1]).toHaveTextContent(/^Annahme seit 10\.12\.2026, \d{2}:\d{2} · WO-2026-0009$/)
    expect(lines[3]).toHaveTextContent('WO-2026-0009')
  })

  it('picks the main action per state', () => {
    renderPage()
    expect(screen.getAllByRole('button', { name: 'Termin annehmen' })).toHaveLength(2)
    const open = screen.getAllByRole('link', { name: 'Auftrag öffnen' })
    expect(open[0]).toHaveAttribute('href', '/workshop/orders/wo-9')
    expect(screen.getByRole('button', { name: /Service starten/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Service' })).toBeInTheDocument()
  })

  it('accepting the appointment opens the start dialog for that vehicle', () => {
    renderPage()
    fireEvent.click(screen.getAllByRole('button', { name: 'Termin annehmen' })[0])
    expect(within(screen.getByTestId('start-dialog')).getByText('Golf')).toBeInTheDocument()
  })

  it('shows no order line and plain service actions for vehicles without an order', () => {
    mocks.result = { vehicles: [vehicle('Polo', 'W-5', null)], customers: [] }
    renderPage()
    expect(screen.queryByTestId('intake-active-order')).toBeNull()
    expect(screen.getByRole('button', { name: /Service starten/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Auftrag öffnen' })).toBeNull()
  })

  it('keeps "Auftrag öffnen" for read-only roles but hides accepting an appointment', () => {
    mocks.role = 'ACCOUNTING'
    renderPage()
    expect(screen.getAllByRole('link', { name: 'Auftrag öffnen' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Termin annehmen' })).toBeNull()
  })
})
