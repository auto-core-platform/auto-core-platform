import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReceiveInventoryStockDialog } from './ReceiveInventoryStockDialog'
import { deInventory } from '@/test/de-inventory'

const receive = vi.fn()
const update = vi.fn()
const item = {
  id: 'item-1',
  sku: 'S1',
  name: 'Filter',
  price: 10,
  cost_price: 6,
  brand_id: 3,
}

vi.mock('@/api/inventory', () => ({
  useInventoryItem: () => ({ data: item }),
  useReceiveInventoryStock: () => ({ mutateAsync: receive, isPending: false }),
  useUpdateInventoryItem: () => ({ mutateAsync: update, isPending: false }),
  useAdjustmentValuation: () => ({ data: undefined }),
}))
vi.mock('@/api/margin-rules', () => ({
  usePriceJumpThreshold: () => ({ data: { price_jump_threshold_percent: 20 } }),
  useRetailSuggestion: () => ({
    data: { retail_price: 13.9, rule_name: 'Kleinteile' },
  }),
}))
vi.mock('@/api/locations', () => ({
  useLocations: () => ({
    data: [{ id: 'bin-1', name: 'Fach 1', code: 'F1', type: 'bin' }],
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

async function enterCostAndBook(adjust: boolean) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ReceiveInventoryStockDialog itemId="item-1" open onOpenChange={vi.fn()} defaultQuantity="4" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('combobox'))
  fireEvent.click(await screen.findByRole('option', { name: 'F1 — Fach 1' }))
  fireEvent.change(screen.getByLabelText(/Einstandspreis/), {
    target: { value: '8,4' },
  })
  const hint = await screen.findByTestId('receive-retail-hint')
  expect(hint).toHaveTextContent('13,90')
  if (adjust) fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(
    screen.getByRole('button', {
      name: deInventory.dialogs.receiveStock.submit,
    }),
  )
}

describe('ReceiveInventoryStockDialog retail adjustment (AUT-2179)', () => {
  beforeEach(() => {
    receive.mockReset().mockResolvedValue(undefined)
    update.mockReset().mockResolvedValue({})
  })
  afterEach(() => cleanup())

  it('saves the new retail price only after the receipt is booked', async () => {
    await enterCostAndBook(true)
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ retail_price: 13.9 })))
    expect(receive.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0] ?? 0)
  })

  it('leaves the retail price alone when the choice is not ticked (cancel path)', async () => {
    await enterCostAndBook(false)
    await waitFor(() => expect(receive).toHaveBeenCalled())
    expect(update).not.toHaveBeenCalled()
  })

  it('does not touch the retail price when the receipt fails', async () => {
    receive.mockRejectedValue(new Error('locked'))
    await enterCostAndBook(true)
    await waitFor(() => expect(receive).toHaveBeenCalled())
    expect(update).not.toHaveBeenCalled()
  })
})
