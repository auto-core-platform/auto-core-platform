import { fireEvent, render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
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

const mocks = vi.hoisted(() => ({ role: 'SALES' as string, result: null as unknown }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('./use-intake-dashboard-prefill', () => ({ useIntakeDashboardPrefill: () => undefined }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSearch: () => ({ isLoading: false, data: { data: mocks.result } }),
}))
vi.mock('@/components/workshop/QuickRegisterDialog', () => ({ QuickRegisterDialog: () => null }))
vi.mock('@/components/workshop/StartServiceDialog', () => ({
  StartServiceDialog: ({ onCreated }: { onCreated?: (order: { id: string }) => void }) => (
    <button type="button" onClick={() => onCreated?.({ id: 'o-10' })}>mock-created</button>
  ),
}))

function render(ui: ReactElement) {
  return rtlRender(<MemoryRouter>{ui}<LocationProbe /></MemoryRouter>)
}

function LocationProbe() {
  return <div data-testid="location">{useLocation().pathname}</div>
}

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
    expect(screen.getByRole('button', { name: /Service starten/ })).toBeInTheDocument()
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
    expect(screen.queryByRole('button', { name: /Service starten/ })).toBeNull()
  })

  it('opens the created order after starting a service (AUT-1951)', async () => {
    mocks.result = WITH_CUSTOMER
    render(<IntakeDashboard />)
    fireEvent.click(screen.getByRole('button', { name: /Service starten/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'mock-created' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/o-10')
  })
})
