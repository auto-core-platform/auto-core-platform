import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { StockLedgerPanel } from './stock-detail-panels'

const role = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useAccess: () => forRole(role.current) }
})
vi.mock('@/api/vehicle-stock')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const cost = deVehicleStock.stockDetail.cost
const baseEntries = [
  { id: 'p1', entry_type: 'PURCHASE', amount: '10000.00', posting_date: '2026-12-01', notes: null },
  {
    id: 'c1', entry_type: 'ADJUSTMENT', amount: '350.00', posting_date: '2026-12-02', notes: null,
    cost_category: 'REPAIR', supplier: 'Smart Repair GmbH', document_reference: 'RE-1',
  },
]
const vehicle = (over: Record<string, unknown> = {}) =>
  ({ id: 'veh-1', stock_status: 'IN_STOCK', cost_basis: '10350.00', ledger_entries: baseEntries, ...over }) as unknown as vehicleStockApi.VehicleStockDetail

function renderPanel(v = vehicle()) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <StockLedgerPanel vehicleId="veh-1" vehicle={v} />
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('StockLedgerPanel journal (AUT-1699)', () => {
  afterEach(cleanup)
  beforeEach(() => {
    vi.mocked(vehicleStockApi.useCreateVehicleCost).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(vehicleStockApi.useReverseVehicleCost).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
  })
  const journal = (entries: unknown[]) =>
    vehicle({
      cost_basis: '9648.00',
      ledger_entries: entries,
      purchases: [{ id: 'pu1', purchase_number: 'VP-2026-0001', status: 'DONE' }],
      workshop_orders: [{ id: 'wo1', order_number: 'WA-2026-0007', status: 'DONE', purpose: 'STOCK_PREP' }],
    })

  it('WHEN the journal has purchase, workshop cost and sale THEN types are translated, dated, linked and the sum is the cost basis', () => {
    renderPanel(
      journal([
        { id: 'a', entry_type: 'PURCHASE', amount: '9348.00', posting_date: '2026-12-01', notes: null, vehicle_purchase_id: 'pu1' },
        { id: 'b', entry_type: 'WORKSHOP_COST', amount: '300.00', posting_date: '2026-12-02', notes: null, workshop_order_id: 'wo1' },
        { id: 'c', entry_type: 'SALE', amount: '12000.00', posting_date: '2026-12-03', notes: null },
      ]),
    )
    const t = deVehicleStock.stockDetail.ledgerTypes
    expect(screen.getByText(t.PURCHASE)).toBeInTheDocument()
    expect(screen.getByText(t.WORKSHOP_COST)).toBeInTheDocument()
    expect(screen.getByText(t.SALE)).toBeInTheDocument()
    expect(screen.queryByText('PURCHASE')).toBeNull()
    expect(screen.getByRole('link', { name: 'VP-2026-0001' })).toHaveAttribute('href', '/vehicle-stock/purchases/pu1')
    expect(screen.getByRole('link', { name: 'WA-2026-0007' })).toHaveAttribute('href', '/workshop/orders/wo1')
    expect(screen.getByText('01.12.2026')).toBeInTheDocument()
    expect(screen.getByTestId('ledger-total')).toHaveTextContent(deVehicleStock.stockDetail.ledgerTotal)
    expect(screen.getByTestId('ledger-total')).toHaveTextContent('9.648,00')
  })

  it('WHEN the journal is empty THEN the empty hint shows and no sum row', () => {
    renderPanel(journal([]))
    expect(screen.getByText(deVehicleStock.stockDetail.noLedger)).toBeInTheDocument()
    expect(screen.queryByTestId('ledger-total')).toBeNull()
  })
})

describe('StockLedgerPanel external cost (AUT-1706)', () => {
  const createMutate = vi.fn()
  const reverseMutate = vi.fn()
  afterEach(cleanup)
  beforeEach(() => {
    vi.clearAllMocks()
    role.current = 'ADMIN'
    createMutate.mockResolvedValue({})
    reverseMutate.mockResolvedValue({})
    vi.mocked(vehicleStockApi.useCreateVehicleCost).mockReturnValue({ mutateAsync: createMutate, isPending: false } as never)
    vi.mocked(vehicleStockApi.useReverseVehicleCost).mockReturnValue({ mutateAsync: reverseMutate, isPending: false } as never)
  })

  it('WHEN the ledger shows a booked cost THEN type, supplier and receipt are readable instead of the raw type', () => {
    renderPanel()
    expect(screen.getByText(cost.categories.REPAIR)).toBeInTheDocument()
    expect(screen.getByText('Smart Repair GmbH · RE-1')).toBeInTheDocument()
    expect(screen.queryByText('ADJUSTMENT')).toBeNull()
  })

  it('WHEN costs can be reversed THEN the action column has a header for screen readers', () => {
    renderPanel()
    expect(screen.getByRole('columnheader', { name: cost.reverse })).toBeInTheDocument()
  })

  it('WHEN a cost was already cancelled THEN the entry and its Storno row offer no further cancel', () => {
    const storno = { id: 'c2', entry_type: 'ADJUSTMENT', amount: '-350.00', posting_date: '2026-12-03', notes: null, cost_category: 'REPAIR', reversal_of_id: 'c1' }
    renderPanel(vehicle({ ledger_entries: [...baseEntries, storno] }))
    expect(screen.queryByRole('button', { name: cost.reverse })).toBeNull()
    expect(screen.getByText(`${cost.reversal}: ${cost.categories.REPAIR}`)).toBeInTheDocument()
  })

  it('WHEN the role lacks the cost permission THEN neither the add nor the cancel action is offered', () => {
    role.current = 'TECH'
    renderPanel()
    expect(screen.queryByRole('button', { name: cost.add })).toBeNull()
    expect(screen.queryByRole('button', { name: cost.reverse })).toBeNull()
    expect(accessForRole('TECH').permissions.has('vehicle_stock.cost.create' as never)).toBe(false)
  })

  it.each(['SOLD', 'ON_ORDER'])('WHEN the vehicle is %s THEN no cost can be added or cancelled', (stockStatus) => {
    renderPanel(vehicle({ stock_status: stockStatus }))
    expect(screen.queryByRole('button', { name: cost.add })).toBeNull()
    expect(screen.queryByRole('button', { name: cost.reverse })).toBeNull()
  })
})
