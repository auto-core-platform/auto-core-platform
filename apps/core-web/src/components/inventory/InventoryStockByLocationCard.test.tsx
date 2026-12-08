import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
const item = { id: 'item-1', sku: 'OF-1007-MAH', name: 'Ölfilter' }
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
  beforeEach(() => {
    stockQuery.current = { data: rows, isLoading: false, error: null }
  })

  it('lists every bin with stock and quantity', () => {
    renderCard()
    expect(screen.getByRole('heading', { name: text.title })).toBeInTheDocument()
    expect(screen.getByText('A01')).toBeInTheDocument()
    expect(screen.getByText('A02')).toBeInTheDocument()
    expect(screen.getByText('10')).toBeInTheDocument()
  })

  it('opens Umlagern with the source bin of the clicked row preselected', () => {
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: text.moveAria.replace('{{location}}', 'A02') }))
    const dialog = screen.getByRole('dialog', { name: deInventory.moveStock.title })
    expect(within(dialog).getByRole('combobox', { name: deInventory.moveStock.from })).toHaveTextContent('Fach A02')
  })

  it('hides Umlagern without the move permission', () => {
    renderCard(false)
    expect(screen.queryByRole('button', { name: /Umlagern ab/ })).not.toBeInTheDocument()
    expect(screen.getByText('A01')).toBeInTheDocument()
  })

  it('shows the empty state', () => {
    stockQuery.current = { data: [], isLoading: false, error: null }
    renderCard()
    expect(screen.getByText(text.empty)).toBeInTheDocument()
  })

  it('shows the error state', () => {
    stockQuery.current = { data: undefined, isLoading: false, error: new Error('x') }
    renderCard()
    expect(screen.getByRole('alert')).toHaveTextContent(text.failed)
  })
})
