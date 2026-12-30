import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import deEnums from '../../../../../locales/de/enums.json'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TyreSetsSummary } from './TyreSetsSummary'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ fetchWithAuth: vi.fn(), role: 'ADMIN' as 'ADMIN' | 'TECH' | 'ACCOUNTING' | 'SALES' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(mocks.role) }
})
vi.mock('./TyreSetEinlagernFlow', () => ({
  TyreSetEinlagernFlow: ({ open, customerId, vehicleId }: { open: boolean; customerId?: string; vehicleId?: string | null }) =>
    open ? <div data-testid="einlagern-flow" data-customer-id={customerId} data-vehicle-id={vehicleId ?? ''} /> : null,
}))

vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))
vi.mock('./TyreSetFormDialog', () => ({
  TyreSetFormDialog: ({ open, existing }: { open: boolean; existing: unknown }) =>
    open ? <div data-testid={existing ? 'edit-dialog' : 'create-dialog'} /> : null,
}))

const winterSet = {
  id: 'set-winter',
  customerId: 'cust-1',
  vehicleId: 'veh-1',
  siteId: 'site-1',
  locationId: 'loc-1',
  locationCode: 'QA1130R-R01',
  label: 'Winter 18"',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'ALLOY',
  dotCodes: [],
  status: 'IN_STORAGE',
  storedSince: '2026-11-25',
  plannedSwapOn: '2026-12-01',
  binLabel: 'QA1130R-R01-A3',
}

const summerSet = {
  ...winterSet,
  id: 'set-summer',
  locationCode: 'QA1130R-R02',
  label: 'Sommer 17"',
  season: 'SUMMER',
  status: 'ON_VEHICLE',
  storedSince: null,
  plannedSwapOn: null,
  binLabel: 'QA1130R-R02-B1',
}

const rackOnlySet = {
  ...winterSet,
  id: 'set-rack-only',
  label: 'Ganzjahr 16"',
  locationCode: 'QA1130R-R03',
  plannedSwapOn: null,
  binLabel: null,
}

function PathDisplay() {
  const { pathname } = useLocation()
  return <div data-testid="path">{pathname}</div>
}

function renderSummary(props: Parameters<typeof TyreSetsSummary>[0]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/start']}>
        <TyreSetsSummary {...props} />
        <PathDisplay />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mocks.role = 'ADMIN'
  mocks.fetchWithAuth.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({ data: [summerSet, winterSet] }),
  })
})

describe('TyreSetsSummary chips', () => {
  it('navigates to the set when any part of each chip is clicked (AUT-1119)', async () => {
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    await screen.findByText('Winter 18"')

    fireEvent.click(screen.getByText(deEnums.status.IN_STORAGE))
    expect(screen.getByTestId('path')).toHaveTextContent('/workshop/tyre-storage/set-winter')

    fireEvent.click(screen.getByText(deEnums.status.ON_VEHICLE))
    expect(screen.getByTestId('path')).toHaveTextContent('/workshop/tyre-storage/set-summer')
  })

  it('exposes each whole chip as one link to the set detail', async () => {
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    await screen.findByText('Winter 18"')

    const winterBadge = screen.getByText(deEnums.status.IN_STORAGE)
    expect(winterBadge.closest('a')).toHaveAttribute('href', '/workshop/tyre-storage/set-winter')
    const summerBadge = screen.getByText(deEnums.status.ON_VEHICLE)
    expect(summerBadge.closest('a')).toHaveAttribute('href', '/workshop/tyre-storage/set-summer')
  })

  it('shows no edit control on read-only surfaces', async () => {
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    await screen.findByText('Winter 18"')

    expect(
      screen.queryAllByRole('button', { name: deInventory.tyreStorage.summary.edit }),
    ).toHaveLength(0)
  })

  it('shows rack, bin and planned swap date on a stored chip', async () => {
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    const winterChip = (await screen.findByText('Winter 18"')).closest('a')!

    expect(winterChip?.textContent).toContain('QA1130R-R01 · QA1130R-R01-A3')
    expect(winterChip?.textContent).toContain('01.12.2026')
  })

  it('shows only the rack code when a stored set has no bin', async () => {
    mocks.fetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [rackOnlySet] }),
    })
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    const chip = (await screen.findByText('Ganzjahr 16"')).closest('a')!

    expect(chip.textContent).toContain('QA1130R-R03')
    expect(chip.textContent).not.toContain('·')
  })

  it('shows no rack or bin on an on-vehicle chip', async () => {
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    const summerChip = (await screen.findByText('Sommer 17"')).closest('a')!

    expect(summerChip.textContent).not.toContain('QA1130R-R02')
  })

  it('lists stored sets before the rest', async () => {
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    await screen.findByText('Winter 18"')

    const chips = screen.getAllByRole('link')
    expect(chips[0]?.textContent).toContain('Winter 18"')
    expect(chips[1]?.textContent).toContain('Sommer 17"')
  })

  it('opens the edit dialog without navigating when Bearbeiten is clicked', async () => {
    renderSummary({ customerId: 'cust-1' })
    await screen.findByText('Winter 18"')

    fireEvent.click(
      screen.getAllByRole('button', { name: deInventory.tyreStorage.summary.edit })[0]!,
    )

    expect(screen.getByTestId('edit-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/start')
  })

  it('opens the Einlagern flow with customer and vehicle preset (AUT-1130)', async () => {
    renderSummary({ vehicleId: 'veh-1', customerId: 'cust-1' })
    await screen.findByText('Winter 18"')
    fireEvent.click(screen.getByRole('button', { name: deInventory.tyreStorage.summary.addSet }))
    expect(screen.getByTestId('einlagern-flow')).toHaveAttribute('data-customer-id', 'cust-1')
    expect(screen.getByTestId('einlagern-flow')).toHaveAttribute('data-vehicle-id', 'veh-1')
  })

  it('offers TECH no Einlagern entry (AUT-1130)', async () => {
    mocks.role = 'TECH'
    renderSummary({ vehicleId: 'veh-1', customerId: 'cust-1' })
    await screen.findByText('Winter 18"')
    expect(screen.queryByRole('button', { name: deInventory.tyreStorage.summary.addSet })).not.toBeInTheDocument()
  })

  it('sends no by-customer request and renders no card for ACCOUNTING (AUT-2233)', async () => {
    mocks.role = 'ACCOUNTING'
    renderSummary({ customerId: 'cust-1' })
    await Promise.resolve()
    expect(mocks.fetchWithAuth).not.toHaveBeenCalled()
    expect(screen.queryByText(deInventory.tyreStorage.summary.title)).not.toBeInTheDocument()
  })

  it('sends no by-customer request for TECH (AUT-2233)', async () => {
    mocks.role = 'TECH'
    renderSummary({ customerId: 'cust-1' })
    await Promise.resolve()
    expect(mocks.fetchWithAuth).not.toHaveBeenCalled()
  })

  it.each(['ADMIN', 'SALES'] as const)('still loads the by-customer card for %s (AUT-2233)', async (role) => {
    mocks.role = role
    renderSummary({ customerId: 'cust-1' })
    await screen.findByText('Winter 18"')
    expect(mocks.fetchWithAuth).toHaveBeenCalledWith('/api/tyre-sets/by-customer/cust-1')
  })

  it('does not request by-customer on the vehicle card (AUT-2233)', async () => {
    renderSummary({ vehicleId: 'veh-1', customerId: 'cust-1', readOnly: true })
    await screen.findByText('Winter 18"')
    expect(mocks.fetchWithAuth).toHaveBeenCalledTimes(1)
    expect(mocks.fetchWithAuth).toHaveBeenCalledWith('/api/tyre-sets/by-vehicle/veh-1')
  })

  it('loads the chips from a single by-vehicle request', async () => {
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    await screen.findByText('Winter 18"')

    expect(mocks.fetchWithAuth).toHaveBeenCalledTimes(1)
    expect(mocks.fetchWithAuth).toHaveBeenCalledWith('/api/tyre-sets/by-vehicle/veh-1')
  })

  // Regression guard (AUT-1112): empty tyre sets section has no sentence.
  it('leaves the section silently empty without "Keine eingelagerten Reifensätze." when there are no sets', async () => {
    mocks.fetchWithAuth.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: [] }),
    })
    renderSummary({ vehicleId: 'veh-1', readOnly: true })

    await screen.findByText(deInventory.tyreStorage.summary.title)
    expect(screen.queryByText(deInventory.tyreStorage.summary.empty)).not.toBeInTheDocument()
  })
})

describe('TyreSetsSummary Räderwechsel (AUT-2097)', () => {
  const swapOrder = { id: 'order-1', customerId: 'cust-1', vehicleId: 'veh-1', odometer: 88000, plate: 'W-1' }

  it('offers Räderwechsel on an open order with a stored set', async () => {
    renderSummary({ vehicleId: 'veh-1', readOnly: true, swapOrder })
    await screen.findByText('Winter 18"')
    expect(screen.getByRole('button', { name: deInventory.tyreStorage.swap.open })).toBeInTheDocument()
  })

  it('hides Räderwechsel without an order (locked or other pages), without a stored set and for TECH', async () => {
    const { unmount } = renderSummary({ vehicleId: 'veh-1', readOnly: true })
    await screen.findByText('Winter 18"')
    expect(screen.queryByRole('button', { name: deInventory.tyreStorage.swap.open })).toBeNull()
    unmount()

    mocks.fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: [summerSet] }) })
    const second = renderSummary({ vehicleId: 'veh-1', readOnly: true, swapOrder })
    await screen.findByText('Sommer 17"')
    expect(screen.queryByRole('button', { name: deInventory.tyreStorage.swap.open })).toBeNull()
    second.unmount()

    mocks.role = 'TECH'
    mocks.fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: [winterSet] }) })
    renderSummary({ vehicleId: 'veh-1', readOnly: true, swapOrder })
    await screen.findByText('Winter 18"')
    expect(screen.queryByRole('button', { name: deInventory.tyreStorage.swap.open })).toBeNull()
  })
})

describe('TyreSetsSummary order row: Räder einlagern (AUT-4183)', () => {
  const order = { id: 'order-1', customerId: 'cust-1', vehicleId: 'veh-1', odometer: 88000, storable: true }
  const store = () => screen.queryByRole('button', { name: deInventory.tyreStorage.summary.storeWheels })
  const serve = (data: object[]) => mocks.fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data }) })
  const renderRow = (swapOrder: object = order, search = '') => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/start${search}`]}>
          <TyreSetsSummary vehicleId="veh-1" readOnly asRow swapOrder={swapOrder as never} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }
  const settled = () => new Promise((resolve) => setTimeout(resolve, 100))

  it('offers Räder einlagern on an open order without any set and opens the dialog for customer and vehicle', async () => {
    serve([])
    renderRow()
    fireEvent.click(await screen.findByRole('button', { name: deInventory.tyreStorage.summary.storeWheels }))
    expect(screen.getByTestId('einlagern-flow')).toHaveAttribute('data-customer-id', 'cust-1')
    expect(screen.getByTestId('einlagern-flow')).toHaveAttribute('data-vehicle-id', 'veh-1')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('offers it beside a set that is on the vehicle, and Räderwechsel instead once one is stored', async () => {
    serve([summerSet])
    const { unmount } = renderRow()
    expect(await screen.findByRole('button', { name: deInventory.tyreStorage.summary.storeWheels })).toBeInTheDocument()
    unmount()
    serve([winterSet])
    renderRow()
    await screen.findByRole('button', { name: deInventory.tyreStorage.swap.open })
    expect(store()).toBeNull()
  })

  it('opens the dialog from ?action=tyreSet.storeForOrder (Cmd+K)', async () => {
    serve([])
    renderRow(order, '?action=tyreSet.storeForOrder')
    expect(await screen.findByTestId('einlagern-flow')).toBeInTheDocument()
  })

  it.each([
    ['a completed or billed order', 'ADMIN', { ...order, storable: false }],
    ['TECH', 'TECH', order],
    ['ACCOUNTING', 'ACCOUNTING', order],
  ] as const)('shows no empty row for %s', async (_name, role, swapOrder) => {
    mocks.role = role
    serve([])
    renderRow(swapOrder)
    await settled()
    expect(screen.queryByTestId('order-tyre-storage-row')).not.toBeInTheDocument()
  })

  it('shows no button while the sets are unknown (loading or failed)', async () => {
    mocks.fetchWithAuth.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    renderRow()
    await settled()
    expect(store()).toBeNull()
  })
})

describe('TyreSetsSummary other owner (AUT-3638)', () => {
  const previousSet = { ...winterSet, customerName: 'Johanna Huber', otherHolder: true }
  const serve = (set: object) => mocks.fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: [set] }) })

  it('names the owner of a set that is not the holder’s on the vehicle record', async () => {
    serve(previousSet)
    renderSummary({ vehicleId: 'veh-1', customerId: 'cust-2', nameOtherOwner: true })

    expect(await screen.findByTestId('tyre-owner-warning')).toHaveTextContent('Johanna Huber')
  })

  it('names nobody for the holder’s set or without the flag', async () => {
    serve({ ...previousSet, otherHolder: false })
    renderSummary({ vehicleId: 'veh-1', customerId: 'cust-1', nameOtherOwner: true })
    await screen.findByText('Winter 18"')
    expect(screen.queryByTestId('tyre-owner-warning')).not.toBeInTheDocument()
    cleanup()
    serve(previousSet)
    renderSummary({ vehicleId: 'veh-1', readOnly: true })
    await screen.findByText('Winter 18"')
    expect(screen.queryByTestId('tyre-owner-warning')).not.toBeInTheDocument()
  })
})
