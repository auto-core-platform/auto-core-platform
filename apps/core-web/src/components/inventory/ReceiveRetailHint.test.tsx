import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exceedsPriceJump, useReceiveRetailOffer } from './ReceiveRetailHint'
import * as inventoryApi from '@/api/inventory'
import * as marginApi from '@/api/margin-rules'

vi.mock('@/api/inventory')
vi.mock('@/api/margin-rules')

const item = { id: 'i1', sku: 'S1', name: 'Filter', price: 10, cost_price: 6, brand_id: 3 }

function setup(suggested: number | null, threshold: number) {
  vi.mocked(inventoryApi.useInventoryItem).mockReturnValue({ data: item } as unknown as ReturnType<
    typeof inventoryApi.useInventoryItem
  >)
  vi.mocked(marginApi.usePriceJumpThreshold).mockReturnValue({
    data: { price_jump_threshold_percent: threshold },
  } as unknown as ReturnType<typeof marginApi.usePriceJumpThreshold>)
  vi.mocked(marginApi.useRetailSuggestion).mockReturnValue({
    data: { retail_price: suggested, rule_name: 'Kleinteile' },
  } as unknown as ReturnType<typeof marginApi.useRetailSuggestion>)
}

describe('exceedsPriceJump', () => {
  it.each([
    [10, 13, 20, true],
    [10, 11, 20, false],
    [10, 7, 20, true],
    [0, 5, 20, true],
  ])('current %s, suggested %s, threshold %s -> %s', (current, suggested, threshold, expected) => {
    expect(exceedsPriceJump(current, suggested, threshold)).toBe(expected)
  })
})

describe('useReceiveRetailOffer', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => cleanup())

  it.each([
    { name: 'above the threshold', suggested: 13.9, cost: 8.4, offer: { suggested: 13.9, current: 10 } },
    { name: 'below the threshold', suggested: 11, cost: 8.4, offer: null },
    { name: 'no matching rule', suggested: null, cost: 8.4, offer: null },
    { name: 'no cost entered', suggested: 13.9, cost: null, offer: null },
    { name: 'cost unchanged', suggested: 13.9, cost: 6, offer: null },
  ])('offer per case: $name', async ({ suggested, cost, offer }) => {
    setup(suggested, 20)
    const { result } = renderHook(() => useReceiveRetailOffer('i1', true, cost))
    // The entered cost settles after a short debounce.
    await new Promise((resolve) => setTimeout(resolve, 400))
    await waitFor(() => expect(result.current).toEqual(offer))
  })

  it.each([1.234, 0.1234])('passes a %s unit cost on as typed, never re-read as thousands', async (cost) => {
    setup(13.9, 20)
    renderHook(() => useReceiveRetailOffer('i1', true, cost))
    await waitFor(() =>
      expect(marginApi.useRetailSuggestion).toHaveBeenLastCalledWith({ cost, brandId: 3, itemId: 'i1' }, true),
    )
  })

  it('passes the item id so the server uses its revenue group', async () => {
    setup(13.9, 20)
    renderHook(() => useReceiveRetailOffer('i1', true, 8.4))
    await waitFor(() =>
      expect(marginApi.useRetailSuggestion).toHaveBeenLastCalledWith({ cost: 8.4, brandId: 3, itemId: 'i1' }, true),
    )
  })
})
