import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InventoryStockByLocationCard } from './InventoryStockByLocationCard'

registerGermanUiForTests()

const stockQuery = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))

vi.mock('@/api/inventory', () => ({
  useInventoryStockByLocation: () => stockQuery.current,
  useMoveInventoryStock: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/locations', () => ({
  useLocations: () => ({
    data: [
      { id: 'bin-1', name: 'Fach A01', code: 'A01', type: 'bin' },
      { id: 'bin-2', name: 'Fach A02', code: 'A02', type: 'bin' },
    ],
  }),
}))

const text = deInventory.stockByLocation
const item = { id: 'item-1', sku: 'OF-1007-MAH', name: 'Ölfilter', unit: 'pcs' }
const rows = [
  { location_id: 'bin-1', location_code: 'A01', location_name: 'Fach A01', quantity_on_hand: 3, quantity_reserved: 1, last_movement_at: '2026-11-21T10:00:00.000Z' },
  { location_id: 'bin-2', location_code: 'A02', location_name: 'Fach A02', quantity_on_hand: 10, quantity_reserved: 0, last_movement_at: null },
]

function renderCard(canMove = true) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InventoryStockByLocationCard item={item} canMove={canMove} />
    </QueryClientProvider>,
  )
}

describe('InventoryStockByLocationCard', () => {
  it('shows the placeholder when a bin has no movement yet', () => {
    stockQuery.current = { data: [rows[1]], isLoading: false, error: null }
    renderCard()
    expect(screen.getByText(new RegExp(`${text.columns.lastMovement}: ${deInventory.partsList.notAvailable}`))).toBeInTheDocument()
  })
})
