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

const server = { available: true }
const calls: string[] = []

beforeEach(() => {
  session.role = 'ADMIN'
  server.available = true
  calls.length = 0
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    const body = url.includes('identity-lookup') ? { available: server.available, suggestion: null } : { id: 'veh-1' }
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
