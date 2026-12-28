import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { deVehicles } from '@/test/de-vehicles'
import deErrors from '../../../../../locales/de/errors.json'
import type { VehicleDetailResponse } from './vehicle-detail-model'
import { VehicleLifecycle } from './VehicleLifecycle'
import { VehicleMoreMenu } from './VehicleMoreMenu'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const access = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'SALES' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useAccess: () => forRole(access.role) }
})

const copy = deVehicles.lifecycle
const httpResponse = (status: number, body?: unknown) =>
  ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body ?? null) }) as Response

const active = { id: 'veh-1', make: 'Skoda', model: 'Octavia', inventory_role: 'CUSTOMER', decommissioned_at: null } as unknown as VehicleDetailResponse
const retired = { ...active, decommissioned_at: '2025-03-14T10:00:00.000Z', decommission_reason: 'SCRAPPED' } as unknown as VehicleDetailResponse

let calls: { url: string; method: string; body?: string }[]
let responses: Record<string, Response>

beforeEach(() => {
  access.role = 'ADMIN'
  calls = []
  responses = {}
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const method = init?.method ?? 'GET'
    calls.push({ url: String(url), method, body: init?.body as string | undefined })
    return responses[`${method} ${String(url)}`] ?? httpResponse(200, { blocker: null })
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderLifecycle(vehicle: VehicleDetailResponse, action?: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/vehicles/veh-1${action ? `?action=${action}` : ''}`]}>
        <Routes>
          <Route path="/vehicles/:id" element={<><VehicleLifecycle vehicle={vehicle} /><VehicleMoreMenu vehicle={vehicle} /></>} />
          <Route path="/vehicles" element={<p>vehicle list</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const writes = () => calls.filter((call) => call.method !== 'GET')

describe('VehicleLifecycle (AUT-3642)', () => {
  it('asks for a reason before decommissioning and sends it', async () => {
    renderLifecycle(active, 'vehicle.decommission')

    const submit = await screen.findByRole('button', { name: copy.decommission.action })
    expect(submit).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.decommission.reasonMissing)

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: copy.reasons.EXPORTED }))
    fireEvent.click(submit)

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.decommission.done))
    expect(writes()).toEqual([{ url: '/api/vehicles/veh-1/decommission', method: 'POST', body: JSON.stringify({ reason: 'EXPORTED' }) }])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('names reason and date on a retired vehicle and reactivates it', async () => {
    renderLifecycle(retired)

    expect(screen.getByTestId('vehicle-decommissioned')).toHaveTextContent(`Stillgelegt: ${copy.reasons.SCRAPPED} · 14.03.2025`)
    fireEvent.click(screen.getByRole('button', { name: copy.reactivate.action }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.reactivate.done))
    expect(writes()).toEqual([{ url: '/api/vehicles/veh-1/reactivate', method: 'POST', body: undefined }])
  })

  it('shows no banner for an active vehicle', () => {
    renderLifecycle(active)
    expect(screen.queryByTestId('vehicle-decommissioned')).not.toBeInTheDocument()
  })

  it('keeps delete disabled and names what blocks it', async () => {
    responses['GET /api/vehicles/veh-1/deletion-check'] = httpResponse(200, { blocker: 'VEHICLE_DELETE_HAS_DOCUMENTS' })
    renderLifecycle(active, 'vehicle.delete')

    await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deErrors.codes.VEHICLE_DELETE_HAS_DOCUMENTS))
    expect(screen.getByRole('button', { name: copy.delete.action })).toBeDisabled()
  })

  it('stays disabled when the check fails', async () => {
    responses['GET /api/vehicles/veh-1/deletion-check'] = httpResponse(500, { message: 'boom' })
    renderLifecycle(active, 'vehicle.delete')

    await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.delete.checkFailed))
    expect(screen.getByRole('button', { name: copy.delete.action })).toBeDisabled()
  })

  it('deletes a free vehicle and returns to the list', async () => {
    responses['DELETE /api/vehicles/veh-1'] = httpResponse(204)
    renderLifecycle(active, 'vehicle.delete')

    const submit = await screen.findByRole('button', { name: copy.delete.action })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)

    expect(await screen.findByText('vehicle list')).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith(copy.delete.done)
  })

  it('reports a refused delete and keeps the dialog', async () => {
    responses['DELETE /api/vehicles/veh-1'] = httpResponse(409, { code: 'VEHICLE_DELETE_HAS_TYRES' })
    renderLifecycle(active, 'vehicle.delete')

    const submit = await screen.findByRole('button', { name: copy.delete.action })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes.VEHICLE_DELETE_HAS_TYRES))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it.each(['vehicle.decommission', 'vehicle.delete'])('opens nothing for a mechanic (%s)', (action) => {
    access.role = 'TECH'
    renderLifecycle(active, action)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(accessForRole('TECH').permissions.has('vehicle.delete')).toBe(false)
  })

  it('offers decommission and delete in the more menu', async () => {
    renderLifecycle(active)

    fireEvent.keyDown(screen.getByRole('button', { name: deVehicles.detail.moreActions }), { key: 'Enter' })

    expect(await screen.findByRole('menuitem', { name: copy.decommission.action })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: copy.delete.action })).toBeInTheDocument()
  })
})
