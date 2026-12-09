import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import errorsDe from '../../../../../locales/de/errors.json'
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
      <StockLedgerPanel vehicleId="veh-1" vehicle={v} />
      <EntityActionConfirmHost />
    </QueryClientProvider>,
  )
}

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

  it('WHEN an authorised user books 350 EUR THEN the request carries amount, type, supplier and receipt', async () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: cost.add }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(cost.amount), { target: { value: '350,00' } })
    fireEvent.change(within(dialog).getByLabelText(cost.supplier), { target: { value: 'Smart Repair GmbH' } })
    fireEvent.change(within(dialog).getByLabelText(cost.document), { target: { value: 'RE-1' } })
    fireEvent.click(within(dialog).getByRole('button', { name: cost.save }))

    await waitFor(() => expect(createMutate).toHaveBeenCalled())
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 350, category: 'REPAIR', supplier: 'Smart Repair GmbH', documentReference: 'RE-1' }),
    )
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(cost.booked))
  })

  it('WHEN the amount is not a valid number THEN an inline error shows and nothing is sent', async () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: cost.add }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(cost.amount), { target: { value: 'abc' } })
    fireEvent.click(within(dialog).getByRole('button', { name: cost.save }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(cost.amountInvalid)
    expect(createMutate).not.toHaveBeenCalled()
  })

  it('WHEN the server refuses with a domain code THEN the translated error text is toasted', async () => {
    createMutate.mockRejectedValue({ status: 422, data: { statusCode: 422, code: 'VEHICLE_COST_NOT_ALLOWED', message: 'x' } })
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: cost.add }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(cost.amount), { target: { value: '10' } })
    fireEvent.click(within(dialog).getByRole('button', { name: cost.save }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errorsDe.codes.VEHICLE_COST_NOT_ALLOWED))
  })

  it('WHEN the ledger shows a booked cost THEN type, supplier and receipt are readable instead of the raw type', () => {
    renderPanel()
    expect(screen.getByText(cost.categories.REPAIR)).toBeInTheDocument()
    expect(screen.getByText('Smart Repair GmbH · RE-1')).toBeInTheDocument()
    expect(screen.queryByText('ADJUSTMENT')).toBeNull()
  })

  it('WHEN a cost is cancelled after confirmation THEN its entry id is sent', async () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: cost.reverse }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(cost.reverseTitle)
    fireEvent.click(within(dialog).getByRole('button', { name: cost.reverse }))

    await waitFor(() => expect(reverseMutate).toHaveBeenCalledWith('c1'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(cost.reversed))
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

  it('WHEN the vehicle is sold THEN no cost can be added or cancelled', () => {
    renderPanel(vehicle({ stock_status: 'SOLD' }))
    expect(screen.queryByRole('button', { name: cost.add })).toBeNull()
    expect(screen.queryByRole('button', { name: cost.reverse })).toBeNull()
  })
})
