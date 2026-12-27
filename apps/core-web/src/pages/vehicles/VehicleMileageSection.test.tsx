import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehicleMileage } from '@/api/vehicle-mileage'
import { VehiclePeekContent } from '@/features/peek/VehiclePeekContent'
import type { Vehicle } from '@/api/types'
import { i18n } from '@/lib/i18n'
import { VehicleMileageSection } from './VehicleMileageSection'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' }))

vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  fetchWithAuth: mocks.fetch,
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const orderReading = {
  mileage: 112500,
  recordedAt: '2026-03-20T08:00:00.000Z',
  source: 'ORDER' as const,
  orderNumber: 'WO-2026-0071',
}
const filled: VehicleMileage = {
  current: orderReading,
  history: [orderReading, { mileage: 100000, recordedAt: '2025-03-01T08:00:00.000Z', source: 'MANUAL', orderNumber: null }],
}

const posted: unknown[] = []
function serve(data: VehicleMileage | 'error') {
  mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push(JSON.parse(init.body as string))
    return data === 'error'
      ? new Response('{}', { status: 500 })
      : new Response(JSON.stringify(data), { status: 200 })
  })
}

function renderWith(node: React.ReactNode, url = '/vehicles/v1') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>{node}</MemoryRouter>
    </QueryClientProvider>,
  )
}
const renderSection = (url?: string, reading: VehicleMileage['current'] = orderReading) =>
  renderWith(<VehicleMileageSection vehicleId='v1' reading={reading} />, url)

beforeEach(async () => {
  await i18n.loadNamespaces('vehicles')
  await i18n.changeLanguage('de')
  mocks.role = 'ADMIN'
  posted.length = 0
})
afterEach(() => cleanup())

describe('VehicleMileageSection (AUT-3636)', () => {
  it('shows value, date and origin, and the earlier readings on one click', async () => {
    serve(filled)
    renderSection()

    expect(screen.getByText('112.500 km')).toBeInTheDocument()
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(screen.getByText(/Stand 20\.0?3\.2026 · Auftrag WO-2026-0071/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Frühere Stände' }))

    const list = await screen.findByRole('list', { name: 'Frühere Stände' })
    expect(within(list).getByText('100.000 km')).toBeInTheDocument()
    expect(within(list).getByText(/2025 · In der Akte erfasst/)).toBeInTheDocument()
  })

  it('saves "125.000" as 125000', async () => {
    serve(filled)
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'km-Stand erfassen' }))
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Kilometerstand eingeben')

    fireEvent.change(screen.getByLabelText(/Neuer Stand/), { target: { value: '125.000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(posted).toEqual([{ mileage: 125000 }]))
    await waitFor(() => expect(screen.queryByLabelText(/Neuer Stand/)).not.toBeInTheDocument())
  })

  it('warns below the last value and sends the confirmation only with the explicit button', async () => {
    serve(filled)
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'km-Stand erfassen' }))
    fireEvent.change(screen.getByLabelText(/Neuer Stand/), { target: { value: '90000' } })

    expect(screen.getByRole('alert')).toHaveTextContent('Niedriger als zuletzt (112.500 km)')
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem speichern' }))

    await waitFor(() => expect(posted).toEqual([{ mileage: 90000, confirmLower: true }]))
  })

  it('names why an unreadable value cannot be saved', async () => {
    serve(filled)
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'km-Stand erfassen' }))
    fireEvent.change(screen.getByLabelText(/Neuer Stand/), { target: { value: '12,5' } })

    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Ganze Kilometer eingeben')
  })

  it('shows the empty state without a history button', () => {
    serve({ current: null, history: [] })
    renderSection(undefined, null)

    expect(screen.getByText('Noch nicht erfasst')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Frühere Stände' })).not.toBeInTheDocument()
  })

  it('does not claim "not recorded" while the reading is not loaded yet', () => {
    serve(filled)
    renderWith(<VehiclePeekContent vehicle={{ id: 'v1', year: 2019 } as Vehicle} t={i18n.getFixedT('de', 'vehicles')} />)

    expect(screen.getByText('Wird geladen…')).toBeInTheDocument()
    expect(screen.queryByText('Noch nicht erfasst')).not.toBeInTheDocument()
  })

  it('shows the load error of the earlier readings', async () => {
    serve('error')
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'Frühere Stände' }))

    expect(await screen.findByText('Kilometerstand nicht ladbar')).toBeInTheDocument()
  })

  it('opens the form from the command palette link', async () => {
    serve(filled)
    renderSection('/vehicles/v1?action=vehicle.recordMileage')

    expect(await screen.findByLabelText(/Neuer Stand/)).toBeInTheDocument()
  })

  it('offers no recording without the permission to edit vehicles', async () => {
    mocks.role = 'ACCOUNTING'
    serve(filled)
    renderSection()

    expect(screen.getByText('112.500 km')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'km-Stand erfassen' })).not.toBeInTheDocument()
  })

  it('shows value, date and origin in the quick view', async () => {
    serve(filled)
    renderWith(
      <VehiclePeekContent
        vehicle={{ id: 'v1', year: 2019, make: 'Skoda', model: 'Octavia', mileage_reading: orderReading } as Vehicle}
        t={i18n.getFixedT('de', 'vehicles')}
      />,
    )

    expect(screen.getByText('112.500 km')).toBeInTheDocument()
    expect(screen.getByText(/Auftrag WO-2026-0071/)).toBeInTheDocument()
  })
})
