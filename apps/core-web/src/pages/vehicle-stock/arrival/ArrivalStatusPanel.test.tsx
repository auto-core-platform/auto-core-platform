import { useEffect } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import deVehicleStock from '../../../../../../locales/de/vehicleStock.json'
import { ArrivalStatusPanel } from './ArrivalStatusPanel'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))

const createOrder = vi.fn()
vi.mock('@/api/workshop', () => ({ useCreateWorkshopOrder: () => ({ mutateAsync: createOrder }) }))

const de = deVehicleStock.arrival
const fetchMock = vi.mocked(fetchWithAuth)
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

const check = {
  id: 'check-1',
  has_findings: true,
  cleared_at: null,
  missing_items: ['Anhängerkupplung'],
  repair_workshop_order_id: null as string | null,
  damages: [{ id: 'damage-1', place: 'Tür links', note: 'Delle' }],
}

let checks: (typeof check)[]
const posted: { url: string; body: unknown }[] = []
let palette: ReturnType<typeof useCurrentRecordActions> = []

function Palette() {
  const actions = useCurrentRecordActions({ entity: 'vehicle_stock', id: 'veh-1' })
  useEffect(() => {
    palette = actions
  })
  return null
}

function renderPanel(notDeliverable = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ArrivalStatusPanel vehicle={{ id: 'veh-1', vin: 'WAUZZZ8K9BA000001', not_deliverable: notDeliverable }} />
        <Palette />
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  checks = [check]
  posted.length = 0
  createOrder.mockReset()
  createOrder.mockResolvedValue({ id: 'order-1' })
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method) {
      posted.push({ url: String(url), body: JSON.parse(String(init.body)) })
      return json(check)
    }
    return json({ delivery_blocked: checks.length > 0, checks })
  })
})

afterEach(cleanup)

describe('ArrivalStatusPanel', () => {
  it('offers only the check for a car without a finding', () => {
    renderPanel(false)
    expect(screen.getByRole('link', { name: de.start })).toBeTruthy()
    expect(screen.queryByText(deVehicleStock.arrival.notDeliverable)).toBeNull()
    expect(screen.queryByRole('button', { name: de.clear })).toBeNull()
    expect(palette).toEqual([])
  })

  it('marks a damaged car and creates its repair order with one click', async () => {
    renderPanel()
    expect(await screen.findByText('Tür links: Delle')).toBeTruthy()
    expect(screen.getByText(de.notDeliverable)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: de.repairOrder }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(createOrder).toHaveBeenCalledTimes(1)
    expect(posted[0].url).toContain('/check-1/repair-order')
    expect(posted[0].body).toEqual({ workshop_order_id: 'order-1' })
  })

  it('links the existing repair order and clears the mark after confirming', async () => {
    checks = [{ ...check, repair_workshop_order_id: 'order-9' }]
    renderPanel()
    const link = await screen.findByRole('link', { name: de.openRepairOrder })
    expect(link.getAttribute('href')).toBe('/workshop/orders/order-9')

    fireEvent.click(screen.getByRole('button', { name: de.clear }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: de.clear }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].url).toContain('/check-1/clear')
  })

  it('offers the repair order and clearing in Cmd+K', async () => {
    renderPanel()
    await screen.findByText('Tür links: Delle')
    expect(palette.map((action) => action.label)).toEqual([de.repairOrder, de.clear])
  })
})
