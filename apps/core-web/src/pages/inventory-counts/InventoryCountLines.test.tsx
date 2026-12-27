import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { InventoryCountLine } from '@/api/inventory-counts'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InventoryCountLines } from './InventoryCountLines'

registerGermanUiForTests()

const accessRole = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  const accesses = { ADMIN: accessForRole('ADMIN'), SALES: accessForRole('SALES') }
  return { useAccess: () => accesses[accessRole.current] }
})

const line = (overrides: Partial<InventoryCountLine>) => ({
  id: 'l', catalogItemId: 'c', sku: 'S', itemName: 'Item', locationId: 'x', locationCode: 'A1',
  expectedQtySnapshot: '10', countedQty: '12', bookingDifference: null,
  addedOnScanner: false, addedOnWeb: false, recountRequested: false, implausible: false, entries: [],
  ...overrides,
}) as InventoryCountLine

function renderLines(lines: InventoryCountLine[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <InventoryCountLines
          lines={lines}
          status="COMPLETED"
          filter="all"
          onFilterChange={vi.fn()}
          actions={{ count: { id: 'count-1', status: 'COMPLETED', countNumber: 'IV-1' }, canEnter: false, canRequestRecount: false, isWriting: false, isImplausible: () => false, queued: [], onEnter: vi.fn(), onRequestRecount: vi.fn() }}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('InventoryCountLines purchase prices (AUT-3137)', () => {
  it('WHEN a sales member reads a completed count THEN no value shows, and differences still do', () => {
    accessRole.current = 'SALES'
    try {
      // The API leaves unitCost out for this role.
      renderLines([line({})])
      expect(screen.queryByTestId('inventory-count-value')).not.toBeInTheDocument()
      expect(screen.queryByTestId('inventory-count-sort')).not.toBeInTheDocument()
      expect(screen.queryByText(deInventory.inventoryCounts.summary.balance)).not.toBeInTheDocument()
      expect(screen.queryByText(deInventory.inventoryCounts.detail.unvalued)).not.toBeInTheDocument()
      expect(screen.getByTestId('inventory-count-summary-differences')).toHaveTextContent('1')
    } finally {
      accessRole.current = 'ADMIN'
    }
  })

  it('WHEN an admin reads a completed count THEN value, sorting and money totals show', () => {
    renderLines([line({ unitCost: '5.50', unitCostSource: 'AVG' })])
    expect(screen.getByTestId('inventory-count-value')).toHaveTextContent('11,00')
    expect(screen.getByTestId('inventory-count-sort')).toBeInTheDocument()
    expect(screen.getByTestId('inventory-count-summary-balance')).toHaveTextContent('11,00')
  })
})
