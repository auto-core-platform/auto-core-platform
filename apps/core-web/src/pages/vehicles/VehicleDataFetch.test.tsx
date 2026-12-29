import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deVehicles from '../../../../../locales/de/vehicles.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { fetchWithAuth } from '@/api/client'
import { VehicleDataFetch } from './VehicleDataFetch'

registerGermanUiForTests()

const session = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(session.role as 'ADMIN') }
})

const server = { available: true, differences: [] as unknown[] }
const patches: unknown[] = []
const calls: string[] = []

beforeEach(() => {
  session.role = 'ADMIN'
  server.available = true
  server.differences = []
  patches.length = 0
  calls.length = 0
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (init?.method === 'PATCH') patches.push(JSON.parse(String(init.body)))
    const body = url.includes('identity-lookup')
      ? { available: server.available, suggestion: null }
      : { id: 'veh-1', differences: server.differences }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
})
afterEach(() => cleanup())

function Search() {
  return <output data-testid="search">{useLocation().search}</output>
}

function show(vin: string | null = 'WVWZZZSYNTH000001', url = '/vehicles/veh-1') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <VehicleDataFetch vehicle={{ id: 'veh-1', vin }} />
        <Search />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const button = () => screen.queryByRole('button', { name: deVehicles.detail.fetchData })
const RESOLVE = 'POST /api/vehicles/veh-1/resolve-identity'

describe('VehicleDataFetch (AUT-3644)', () => {
  it('WHEN data is fetched THEN it asks first and resolves the vehicle only after the confirmation', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: deVehicles.detail.fetchData }))

    expect(screen.getByRole('alertdialog')).toHaveTextContent(deVehicles.detail.fetchDataText)
    expect(calls).not.toContain(RESOLVE)
    fireEvent.click(screen.getByRole('button', { name: deVehicles.detail.fetchDataConfirm }))

    await waitFor(() => expect(calls).toContain(RESOLVE))
  })

  async function fetchWithDifferences() {
    server.differences = [
      { field: 'make', current: 'Skoda', suggested: 'Volkswagen' },
      { field: 'year', current: 2004, suggested: 2024 },
    ]
    show()
    fireEvent.click(await screen.findByRole('button', { name: deVehicles.detail.fetchData }))
    fireEvent.click(screen.getByRole('button', { name: deVehicles.detail.fetchDataConfirm }))
    return screen.findByTestId('vehicle-data-differences')
  }
  const copy = deVehicles.dataDifferences

  it('shows old and new value per field and saves only the ticked ones (AUT-4745)', async () => {
    const dialog = await fetchWithDifferences()

    for (const value of ['Bisher: Skoda', 'Neu: Volkswagen', 'Bisher: 2004', 'Neu: 2024']) {
      expect(dialog).toHaveTextContent(value)
    }
    const apply = screen.getByRole('button', { name: copy.apply })
    expect(apply).toBeDisabled()
    expect(apply).toHaveAccessibleDescription(copy.selectFirst)
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(deVehicles.dialog.year) }))
    fireEvent.click(apply)

    await waitFor(() => expect(patches).toEqual([{ year: 2024, expected_values: { year: 2004 } }]))
    await waitFor(() => expect(screen.queryByTestId('vehicle-data-differences')).not.toBeInTheDocument())
  })

  it('writes nothing when the user keeps all values (AUT-4745)', async () => {
    await fetchWithDifferences()

    fireEvent.click(screen.getByRole('button', { name: copy.keep }))

    expect(screen.queryByTestId('vehicle-data-differences')).not.toBeInTheDocument()
    expect(patches).toEqual([])
  })

  it('opens the confirmation from the Cmd+K link once the provider answered', async () => {
    show(undefined, '/vehicles/veh-1?action=vehicle.fetchData')

    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('search')).toBeEmptyDOMElement())
  })

  it('shows no button without a provider', async () => {
    server.available = false
    show()

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(button()).not.toBeInTheDocument()
  })

  it.each([
    ['without a VIN', 'ADMIN', null],
    ['without the permission', 'TECH', 'WVWZZZSYNTH000001'],
  ])('shows no button and asks nothing %s', (_name, role, vin) => {
    session.role = role
    show(vin)

    expect(button()).not.toBeInTheDocument()
    expect(calls).toEqual([])
  })
})
