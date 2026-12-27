import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'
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

  it('WHEN a preparation order booked a fee line THEN the journal shows its text (AUT-4682)', () => {
    renderPanel(
      journal([
        { id: 'f', entry_type: 'ADJUSTMENT', amount: '600.00', posting_date: '2026-12-02', notes: 'Lackierung', cost_category: 'OTHER', workshop_order_id: 'wo1' },
      ]),
    )
    expect(screen.getByText('Lackierung')).toBeInTheDocument()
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

describe('StockLedgerPanel buy-back (AUT-3580)', () => {
  afterEach(cleanup)
  beforeEach(() => {
    role.current = 'ADMIN'
    vi.mocked(vehicleStockApi.useCreateVehicleCost).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(vehicleStockApi.useReverseVehicleCost).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
  })
  const row = (id: string, entry_type: string, amount: string, over: Record<string, unknown> = {}) =>
    ({ id, entry_type, amount, posting_date: '2026-12-01', notes: null, ...over })
  const boughtTwice = vehicle({
    cost_basis: '12000.00',
    purchases: [
      { id: 'pu2', purchase_number: 'VP-2026-0002', status: 'DONE' },
      { id: 'pu1', purchase_number: 'VP-2026-0001', status: 'DONE' },
    ],
    ledger_entries: [
      row('a', 'PURCHASE', '10000.00', { vehicle_purchase_id: 'pu1' }),
      row('b', 'WORKSHOP_COST', '2400.00'),
      row('c', 'SALE', '15000.00'),
      row('d', 'PURCHASE', '12000.00', { vehicle_purchase_id: 'pu2' }),
    ],
  })
  const types = deVehicleStock.stockDetail.ledgerTypes

  it('WHEN the car was bought back THEN the earlier Ankauf is closed and the sum is the current one', () => {
    renderPanel(boughtTwice)
    expect(screen.getByRole('button', { name: 'Ankauf VP-2026-0001' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Ankauf VP-2026-0002')).toBeInTheDocument()
    expect(screen.queryByText(types.WORKSHOP_COST)).toBeNull()
    expect(screen.queryByText(types.SALE)).toBeNull()
    expect(screen.getByRole('link', { name: 'VP-2026-0002' })).toBeInTheDocument()
    expect(screen.getByTestId('ledger-total')).toHaveTextContent('12.000,00')
  })

  it('WHEN the earlier Ankauf is opened THEN its rows show and close again', () => {
    renderPanel(boughtTwice)
    const toggle = screen.getByRole('button', { name: 'Ankauf VP-2026-0001' })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(types.WORKSHOP_COST)).toBeInTheDocument()
    expect(screen.getByText(types.SALE)).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(screen.queryByText(types.WORKSHOP_COST)).toBeNull()
  })

  it('WHEN the earlier Ankauf is opened THEN only the current Ankauf offers to cancel a cost', () => {
    const external = { cost_category: 'REPAIR' }
    renderPanel(
      vehicle({
        ledger_entries: [
          row('a', 'PURCHASE', '10000.00', { vehicle_purchase_id: 'pu1' }),
          row('b', 'ADJUSTMENT', '2400.00', external),
          row('c', 'PURCHASE', '12000.00', { vehicle_purchase_id: 'pu2' }),
          row('d', 'ADJUSTMENT', '250.00', external),
        ],
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: /^Ankauf/ }))
    expect(screen.getAllByText(cost.categories.REPAIR)).toHaveLength(2)
    const buttons = screen.getAllByRole('button', { name: cost.reverse })
    expect(buttons).toHaveLength(1)
    expect(buttons[0].closest('tr')).toHaveTextContent('250,00')
  })

  it('WHEN a sale was taken back or a price corrected THEN they stay under their Ankauf without a group row', () => {
    renderPanel(
      vehicle({
        ledger_entries: [
          row('a', 'PURCHASE', '10000.00', { vehicle_purchase_id: 'pu1' }),
          row('b', 'SALE', '15000.00'),
          row('c', 'SALE', '15000.00', { reversal_of_id: 'b' }),
          row('d', 'PURCHASE', '10000.00', { vehicle_sale_id: 's1' }),
          row('e', 'PURCHASE', '-500.00', { vehicle_purchase_id: 'pu1' }),
        ],
      }),
    )
    expect(screen.queryByText(/^Ankauf /)).toBeNull()
    expect(screen.getAllByText(types.PURCHASE)).toHaveLength(3)
  })
})

describe('StockLedgerPanel cost after the sale and credits (AUT-3589)', () => {
  const createMutate = vi.fn()
  afterEach(cleanup)
  beforeEach(() => {
    vi.clearAllMocks()
    role.current = 'ADMIN'
    createMutate.mockResolvedValue({})
    vi.mocked(vehicleStockApi.useCreateVehicleCost).mockReturnValue({ mutateAsync: createMutate, isPending: false } as never)
    vi.mocked(vehicleStockApi.useReverseVehicleCost).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
  })
  const sold = (entries: unknown[] = baseEntries) =>
    vehicle({ stock_status: null, sales: [{ id: 's1', sale_number: 'VS-2026-0001', status: 'INVOICED' }], ledger_entries: entries })
  const openDialog = () => fireEvent.click(screen.getByRole('button', { name: cost.add }))
  const chooseCredit = () => {
    fireEvent.click(screen.getByRole('combobox', { name: cost.kind }))
    fireEvent.click(screen.getByRole('option', { name: cost.kinds.CREDIT }))
  }
  const submit = async (amount: string) => {
    fireEvent.change(screen.getByLabelText(cost.amount), { target: { value: amount } })
    fireEvent.click(screen.getByRole('button', { name: cost.save }))
  }

  it('WHEN the car is sold THEN a cost can still be added, with the hint that it counts to the sale, but not cancelled', async () => {
    renderPanel(sold())
    expect(screen.queryByRole('button', { name: cost.reverse })).toBeNull()
    openDialog()
    fireEvent.click(screen.getByRole('button', { name: cost.lateHintLabel }))
    expect(screen.getAllByText(cost.lateHint).length).toBeGreaterThan(0)
    await submit('250')
    await waitFor(() => expect(createMutate).toHaveBeenCalledWith(expect.objectContaining({ amount: 250, kind: undefined })))
  })

  it('WHEN the car is in stock THEN the dialog shows no late hint', () => {
    renderPanel()
    openDialog()
    expect(screen.queryByRole('button', { name: cost.lateHintLabel })).toBeNull()
  })

  it('WHEN "Gutschrift" is chosen THEN a positive amount is sent as a credit and confirmed as such', async () => {
    renderPanel()
    openDialog()
    chooseCredit()
    await submit('200')
    await waitFor(() => expect(createMutate).toHaveBeenCalledWith(expect.objectContaining({ amount: 200, kind: 'CREDIT' })))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(cost.creditBooked))
  })

  it('WHEN booking the late cost fails (locked period) THEN the dialog stays open and says why', async () => {
    createMutate.mockRejectedValue(new Error('Periode gesperrt'))
    renderPanel(sold())
    openDialog()
    await submit('250')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('WHEN costs were booked after the sale THEN they are marked late, with the credit and the sale result named', () => {
    const row = (id: string, entry_type: string, amount: string, over: Record<string, unknown> = {}) =>
      ({ id, entry_type, amount, posting_date: '2026-12-05', notes: null, ...over })
    renderPanel(
      sold([
        ...baseEntries,
        row('sale', 'SALE', '-15000.00'),
        row('late', 'ADJUSTMENT', '250.00', { cost_category: 'PAINT' }),
        row('corr', 'COST_OF_SALE_CORRECTION', '250.00', { cost_category: 'PAINT' }),
        row('credit', 'ADJUSTMENT', '-200.00', { cost_category: 'TRANSPORT' }),
      ]),
    )
    expect(screen.getByText(`${cost.late}: ${cost.categories.PAINT}`)).toBeInTheDocument()
    expect(screen.getByText(`${cost.saleResult}: ${cost.categories.PAINT}`)).toBeInTheDocument()
    expect(screen.getByText(`${cost.late}: ${cost.kinds.CREDIT}: ${cost.categories.TRANSPORT}`)).toBeInTheDocument()
    expect(screen.getByText(cost.categories.REPAIR)).toBeInTheDocument()
  })
})
