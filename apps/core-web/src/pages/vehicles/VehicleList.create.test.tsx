import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import { fetchWithAuth } from '@/api/client'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { deVehicles } from '@/test/de-vehicles'
import errorsDe from '../../../../../locales/de/errors.json'
import deCommon from '../../../../../locales/de/common.json'
import VehicleList from './VehicleList'

// Only the network boundary is faked. The real list, create dialog, create mutation and vehicles query run together.
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const httpResponse = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response

const serverVehicle = (id: string) => ({
  id,
  make: 'Skoda',
  model: 'Octavia',
  year: 2021,
  vin: 'TMBJJ7NE0M0123456',
  plate: 'W-12345',
  customer: null,
})

type Gate = { promise: Promise<Response>; resolve: (value: Response) => void }
type FakeServer = { vehicles: ReturnType<typeof serverVehicle>[]; gets: number; posts: Record<string, unknown>[]; gate: Gate | null }
let server: FakeServer

function newGate(): Gate {
  let resolve!: (value: Response) => void
  const promise = new Promise<Response>((done) => { resolve = done })
  return { promise, resolve }
}

/** A non-cursor sort keeps the paged offset list whose refetch lifecycle these tests cover (AUT-957). */
const OFFSET_LIST = '/vehicles?sortField=customer&sortDirection=asc'

function renderList(entry = OFFSET_LIST) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[entry]}>
            <Routes>
              <Route path="/vehicles" element={<VehicleList />} />
            </Routes>
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

async function fillVehicle(vin?: string) {
  fireEvent.click(await screen.findByRole('button', { name: deVehicles.list.addVehicle }))
  fireEvent.change(await screen.findByLabelText(deVehicles.dialog.make), { target: { value: 'Skoda' } })
  fireEvent.change(screen.getByLabelText(deVehicles.dialog.model), { target: { value: 'Octavia' } })
  fireEvent.change(screen.getByLabelText(deVehicles.dialog.year), { target: { value: '2021' } })
  if (vin) fireEvent.change(screen.getByLabelText(deVehicles.dialog.vin), { target: { value: vin } })
}

const clickCreate = (clicks = 1) => {
  const submit = screen.getByRole('button', { name: deVehicles.dialog.create })
  for (let i = 0; i < clicks; i += 1) fireEvent.click(submit)
}

const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)
const settle = () => act(() => new Promise((done) => setTimeout(done, 30)))

beforeEach(() => {
  server = { vehicles: [], gets: 0, posts: [], gate: null }
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const target = String(url)
    if (target.startsWith('/api/vehicles/capped-count')) {
      return httpResponse(200, { count: server.vehicles.length, isCapped: false })
    }
    if (!target.startsWith('/api/vehicles')) return httpResponse(200, { data: [] })
    if (init?.method !== 'POST' && /^\/api\/vehicles\/srv-1/.test(target)) return httpResponse(200, serverVehicle('srv-1'))
    if (init?.method === 'POST') {
      server.posts.push(JSON.parse(String(init.body)))
      return server.gate ? server.gate.promise : httpResponse(201, serverVehicle('srv-1'))
    }
    server.gets += 1
    if (!target.includes('sortField=customer')) {
      return httpResponse(200, { data: server.vehicles, meta: { hasNextPage: false, nextCursor: null } })
    }
    return httpResponse(200, { data: server.vehicles, meta: { total: server.vehicles.length, page: 1, pageSize: 10, pageCount: 1 } })
  })
})

afterEach(() => {
  cleanup()
  vi.mocked(fetchWithAuth).mockReset()
})

const vinTaken = () =>
  httpResponse(409, {
    code: 'VEHICLE_VIN_DUPLICATE',
    message: 'Another vehicle already has this VIN.',
    existingVehicleId: 'veh-existing',
    existingVehicleLabel: 'VW Golf VII, W-12345AB (Max Mustermann)',
  })

describe('VehicleList create waits for the server (AUT-2485)', () => {
  it('shows no row before the server confirmed, keeps the dialog open, then closes and lists the vehicle', async () => {
    renderList()
    await waitFor(() => expect(server.gets).toBe(1))
    server.gate = newGate()
    await fillVehicle()
    clickCreate()

    await settle()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByText(deCommon.dataTable.loading.pendingRow)).not.toBeInTheDocument()
    expect(screen.queryByText('Skoda Octavia')).not.toBeInTheDocument()

    server.vehicles = [serverVehicle('srv-1')]
    server.gate.resolve(httpResponse(201, serverVehicle('srv-1')))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(bodyRows()).toHaveLength(1))
    expect(bodyRows()[0]).toHaveTextContent('Skoda Octavia')
    expect(bodyRows()[0]).not.toHaveAttribute('aria-disabled', 'true')
    expect(server.posts).toHaveLength(1)
  })

  it('sends one create when the submit button is clicked twice', async () => {
    renderList()
    await waitFor(() => expect(server.gets).toBe(1))
    server.gate = newGate()
    await fillVehicle()
    clickCreate(2)
    await settle()

    expect(server.posts).toHaveLength(1)
  })

  it('keeps the dialog and all entries and adds no list row when the server answers 5xx', async () => {
    renderList()
    await waitFor(() => expect(server.gets).toBe(1))
    server.gate = newGate()
    await fillVehicle()
    clickCreate()

    server.gate.resolve(httpResponse(500, { message: 'boom' }))

    await waitFor(() => expect(screen.getByRole('button', { name: deVehicles.dialog.create })).toBeEnabled())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText(deVehicles.dialog.make)).toHaveValue('Skoda')
    expect(screen.getByLabelText(deVehicles.dialog.model)).toHaveValue('Octavia')
    expect(screen.getByLabelText(deVehicles.dialog.year)).toHaveValue(2021)
    expect(screen.queryByText(deCommon.dataTable.loading.pendingRow)).not.toBeInTheDocument()
    expect(screen.queryByRole('row', { name: /Skoda Octavia/ })).not.toBeInTheDocument()
  })

  it('shows the server text of an invalid VIN at the VIN field and keeps the dialog open', async () => {
    renderList()
    await waitFor(() => expect(server.gets).toBe(1))
    server.gate = newGate()
    await fillVehicle('WVWZZZ1KZ8W123457')
    clickCreate()

    server.gate.resolve(httpResponse(400, { statusCode: 400, code: 'VEHICLE_VIN_INVALID', message: 'vin invalid' }))

    const notice = await screen.findByTestId('vehicle-vin-refusal')
    expect(notice).toHaveTextContent(errorsDe.codes.VEHICLE_VIN_INVALID)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText(deVehicles.dialog.make)).toHaveValue('Skoda')
  })

  it('shows a quiet em dash instead of "Nicht zugewiesen" for unassigned vehicles (AUT-1112)', async () => {
    server.vehicles = [serverVehicle('srv-unassigned')]
    renderList()

    await screen.findByText('Skoda Octavia')
    expect(screen.queryByText(deVehicles.shared.unassigned)).not.toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  describe('VIN already taken (AUT-1747)', () => {
    it('keeps the dialog open with every entry and names the vehicle at the VIN field, not in the list', async () => {
      renderList()
      await waitFor(() => expect(server.gets).toBe(1))
      server.gate = newGate()
      await fillVehicle('wvw zzz 1kz 8w 123456')
      clickCreate()

      server.gate.resolve(vinTaken())

      const dialog = await screen.findByRole('dialog')
      const notice = await within(dialog).findByTestId('vehicle-vin-refusal')
      expect(notice).toHaveTextContent(errorsDe.codes.VEHICLE_VIN_DUPLICATE.replace('{{existingVehicleLabel}}', 'VW Golf VII, W-12345AB (Max Mustermann)'))
      expect(within(notice).getByRole('link', { name: deVehicles.dialog.openExisting })).toHaveAttribute('href', '/vehicles/veh-existing')
      expect(screen.getByLabelText(deVehicles.dialog.make)).toHaveValue('Skoda')
      expect(screen.getByLabelText(deVehicles.dialog.vin)).toHaveValue('wvw zzz 1kz 8w 123456')
      expect(screen.queryByText(deCommon.dataTable.loading.pendingRow)).not.toBeInTheDocument()
      expect(screen.getAllByRole('link', { name: deVehicles.dialog.openExisting, hidden: true })).toHaveLength(1)
    })

    it('creates the vehicle and closes the dialog once the VIN is corrected and sent again', async () => {
      renderList()
      await waitFor(() => expect(server.gets).toBe(1))
      server.gate = newGate()
      await fillVehicle('WVWZZZ1KZ8W123456')
      clickCreate()
      server.gate.resolve(vinTaken())
      await screen.findByTestId('vehicle-vin-refusal')

      fireEvent.change(screen.getByLabelText(deVehicles.dialog.vin), { target: { value: 'WVWZZZ1KZ8W123457' } })
      expect(screen.queryByTestId('vehicle-vin-refusal')).not.toBeInTheDocument()
      server.gate = null
      server.vehicles = [serverVehicle('srv-1')]
      clickCreate()

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(server.posts).toHaveLength(2)
      expect(server.posts[1]).toMatchObject({ vin: 'WVWZZZ1KZ8W123457' })
    })
  })
})

describe('VehicleList drive and type marks (AUT-3639)', () => {
  it('marks an electric vehicle and a trailer in their rows', async () => {
    server.vehicles = [
      { ...serverVehicle('srv-1'), ...{ fuel_type: 'ELECTRIC' } },
      { ...serverVehicle('srv-2'), ...{ vehicle_type: 'TRAILER' } },
    ]
    renderList()
    await waitFor(() => expect(bodyRows()).toHaveLength(2))
    expect(bodyRows()[0]).toHaveTextContent(deCommon.powertrain.electric)
    expect(bodyRows()[1]).toHaveTextContent(deCommon.vehicleType.TRAILER)
  })
})
