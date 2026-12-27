import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InventoryStockByLocationCard } from './InventoryStockByLocationCard'

registerGermanUiForTests()

const stockQuery = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))

vi.mock('@/api/inventory', () => ({
  useInventoryItem: () => ({ data: { unit: 'l' } }),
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
  { location_id: 'bin-1', location_code: 'A01', location_name: 'Fach A01', quantity_on_hand: 3, quantity_reserved: 1, last_movement_at: '2026-11-21T10:00:00.000Z', transfer_reservations: [{ transfer_id: 't-1', transfer_number: 'TR-2026-0001', quantity: 1 }] },
  { location_id: 'bin-2', location_code: 'A02', location_name: 'Fach A02', quantity_on_hand: 10, quantity_reserved: 0, last_movement_at: null, transfer_reservations: [] },
]

function renderCard(canMove = true, url = '/inventory/item-1/ledger') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <QueryClientProvider client={new QueryClient()}>
        <InventoryStockByLocationCard item={item} canMove={canMove} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('InventoryStockByLocationCard', () => {
  it('shows the placeholder when a bin has no movement yet', () => {
    stockQuery.current = { data: [rows[1]], isLoading: false, error: null }
    renderCard()
    expect(screen.getByText(new RegExp(`${text.columns.lastMovement}: ${deInventory.partsList.notAvailable}`))).toBeInTheDocument()
  })

  it('links the stock transfer that holds reserved stock (AUT-3548)', () => {
    stockQuery.current = { data: rows, isLoading: false, error: null }
    renderCard()
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', '/stock-transfers/t-1')
    expect(links[0]).toHaveTextContent(/Reserviert für TR-2026-0001: 1/)
  })

  it('opens the move dialog from the Strg+K deep link when the role may move stock', async () => {
    stockQuery.current = { data: rows, isLoading: false, error: null }
    renderCard(true, '/inventory/item-1/ledger?action=inventoryItem.move')
    expect(await screen.findByRole('dialog')).toBeVisible()
  })

  it('ignores the move deep link without the stock.move permission', () => {
    stockQuery.current = { data: rows, isLoading: false, error: null }
    renderCard(false, '/inventory/item-1/ledger?action=inventoryItem.move')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
