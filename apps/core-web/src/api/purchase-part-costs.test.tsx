import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolvePurchaseUnitCost } from '@/pages/purchase-orders/purchase-unit-cost'
import { usePartSuggestions } from '@/pages/purchase-orders/usePartSuggestions'
import { fetchWithAuth } from './client'
import { usePartsWithCosts } from './purchase-part-costs'

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  const access = accessForRole('SALES')
  return { useAccess: () => access }
})
// The stock API answers a sales member without cost_price and vendor_costs.
vi.mock('./inventory', () => {
  const answer = { data: { data: [{ id: 'part-1', sku: 'F-1', name: 'Filter', brand: 'Bosch', quantity_available: 0 }] } }
  return { useInventory: () => answer }
})
vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const costs = [{ catalogItemId: 'part-1', cost_price: 12, vendor_costs: [{ vendor_id: 'vendor-1', last_cost: 9.5 }] }]

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
}

describe('purchase prices for ordering and billing (AUT-3137)', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(costs)))
  })

  it('WHEN a sales member searches parts for an order THEN the supplier price is there', async () => {
    const { result } = renderHook(() => usePartSuggestions('filter', 'vendor-1', false), { wrapper })
    // No hit before its price is known, so none can be staged unpriced.
    expect(result.current.filteredInventory).toEqual([])

    await waitFor(() => expect(result.current.filteredInventory).toHaveLength(1))
    expect(resolvePurchaseUnitCost(result.current.filteredInventory[0], 'vendor-1')).toBe(9.5)
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/purchase-order-part-costs?itemIds=part-1')
  })

  it('WHEN a sales member enters a supplier bill THEN the catalog cost is there', async () => {
    const parts = [{ id: 'part-1' }]
    const { result } = renderHook(() => usePartsWithCosts('invoice', parts), { wrapper })

    await waitFor(() => expect(result.current.parts).toEqual([{ id: 'part-1', cost_price: 12, vendor_costs: costs[0].vendor_costs }]))
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/purchase-invoice-part-costs?itemIds=part-1')
  })

  it('WHEN the hits already carry prices THEN nothing is looked up', () => {
    const parts = [{ id: 'part-1', cost_price: null }]
    const { result } = renderHook(() => usePartsWithCosts('order', parts), { wrapper })

    expect(result.current.parts).toEqual(parts)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('WHEN the price lookup fails THEN the hits still show, without a price', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 500 }))
    const parts = [{ id: 'part-1' }]
    const { result } = renderHook(() => usePartsWithCosts('order', parts), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.parts).toEqual(parts)
  })
})
