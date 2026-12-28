import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { WorkshopSearchResponse } from '@/api/types'
import { IntakeDashboard } from './IntakeDashboard'

type Data = WorkshopSearchResponse['data']

const suggestions = {
  vehicles: [],
  customers: [{ id: 'c1', first_name: 'Markus', last_name: 'Gruber', vehicles: [] }],
} as unknown as NonNullable<Data['suggestions']>

const mocks = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock('@/components/customers/use-overdue-customers', () => ({ useOverdueCustomers: () => new Map() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@tanstack/react-query', async (importOriginal) => ({ ...(await importOriginal<typeof import('@tanstack/react-query')>()), useQueryClient: () => ({ invalidateQueries: vi.fn() }) }))
vi.mock('@/api/vehicles', () => ({ useUpdateVehicle: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('./use-intake-dashboard-prefill', () => ({ useIntakeDashboardPrefill: () => ({ ownerlessVehicle: null }) }))
vi.mock('@/api/workshop', () => ({ useWorkshopSearch: () => ({ isLoading: false, data: { data: mocks.data } }) }))
vi.mock('./IntakeTodayList', () => ({ IntakeTodayList: () => null }))
vi.mock('./IntakeDashboardDialog', () => ({ IntakeDashboardDialog: () => null }))

function renderWith(data: Partial<Data>) {
  mocks.data = { vehicles: [], customers: [], ...data }
  render(<MemoryRouter><IntakeDashboard /></MemoryRouter>)
  // The empty state waits for a searched term of two characters.
  return screen.getByRole('textbox')
}

describe('intake search "Meinten Sie" (AUT-3924)', () => {
  it('shows the similar records above "register new vehicle" and drops the "no results" line', async () => {
    fireEvent.change(renderWith({ suggestions }), { target: { value: 'Grubr' } })

    const heading = await screen.findByRole('heading', { name: 'Meinten Sie …' })
    const register = await screen.findByRole('button', { name: 'Neues Fahrzeug anlegen' })
    expect(screen.getByText(/Gruber/)).toBeInTheDocument()
    expect(heading.compareDocumentPosition(register) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('Keine Treffer.')).not.toBeInTheDocument()
  })

  it('keeps the plain empty state when nothing is similar', async () => {
    fireEvent.change(renderWith({}), { target: { value: 'Zzqxv' } })

    expect(await screen.findByText('Keine Treffer.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Meinten Sie …' })).not.toBeInTheDocument()
  })
})
