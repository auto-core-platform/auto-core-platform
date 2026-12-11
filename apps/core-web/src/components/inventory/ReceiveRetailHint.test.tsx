import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReceiveRetailHint, exceedsPriceJump } from './ReceiveRetailHint'
import * as inventoryApi from '@/api/inventory'
import * as marginApi from '@/api/margin-rules'
import { deInventory } from '@/test/de-inventory'

vi.mock('@/api/inventory')
vi.mock('@/api/margin-rules')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const item = { id: 'i1', sku: 'S1', name: 'Filter', price: 10, cost_price: 6, brand_id: 3 }
const mutateAsync = vi.fn().mockResolvedValue({})

function setup(suggested: number | null, threshold = 20) {
  vi.mocked(inventoryApi.useInventoryItem).mockReturnValue({ data: item } as unknown as ReturnType<
    typeof inventoryApi.useInventoryItem
  >)
  vi.mocked(inventoryApi.useUpdateInventoryItem).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof inventoryApi.useUpdateInventoryItem>)
  vi.mocked(marginApi.usePriceJumpThreshold).mockReturnValue({
    data: { price_jump_threshold_percent: threshold },
  } as unknown as ReturnType<typeof marginApi.usePriceJumpThreshold>)
  vi.mocked(marginApi.useRetailSuggestion).mockReturnValue({
    data: { retail_price: suggested, rule_name: 'Kleinteile' },
  } as unknown as ReturnType<typeof marginApi.useRetailSuggestion>)
}

describe('ReceiveRetailHint', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => cleanup())

  it('compares the rule price with the price jump threshold', () => {
    expect(exceedsPriceJump(10, 13, 20)).toBe(true)
    expect(exceedsPriceJump(10, 11, 20)).toBe(false)
    expect(exceedsPriceJump(0, 5, 20)).toBe(true)
  })

  it('offers the new retail price above the threshold and applies it', async () => {
    setup(13.9)
    render(<ReceiveRetailHint itemId="i1" open enteredCost={8.4} />)
    expect(screen.getByTestId('receive-retail-hint')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deInventory.retailSuggestion.receiveApply }))
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        sku: 'S1',
        name: 'Filter',
        cost_price: 6,
        retail_price: 13.9,
        brandId: 3,
      }),
    )
  })

  it('stays hidden below the threshold', () => {
    setup(11)
    render(<ReceiveRetailHint itemId="i1" open enteredCost={8.4} />)
    expect(screen.queryByTestId('receive-retail-hint')).not.toBeInTheDocument()
  })

  it('stays hidden without a matching rule', () => {
    setup(null)
    render(<ReceiveRetailHint itemId="i1" open enteredCost={8.4} />)
    expect(screen.queryByTestId('receive-retail-hint')).not.toBeInTheDocument()
  })
})
