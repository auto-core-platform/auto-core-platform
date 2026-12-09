import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { InventoryTransaction } from '@/api/types'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InventoryLedgerCard } from './InventoryLedgerCard'

registerGermanUiForTests()

function makeTransaction(index: number): InventoryTransaction {
  return {
    id: `tx-${index}`,
    quantity: '1',
    type: 'PURCHASE_RECEIPT',
    reference_id: `REF-${index}`,
    createdAt: '2026-01-01T10:00:00.000Z',
    item: { sku: 'SKU', name: 'Part' },
    location: { name: 'Fach 1' },
  } as InventoryTransaction
}

function renderCard(props: Partial<React.ComponentProps<typeof InventoryLedgerCard>> = {}) {
  const transactions = Array.from({ length: 20 }, (_, index) => makeTransaction(index))
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <InventoryLedgerCard itemId="item-1" transactions={transactions} isLoading={false} error={null} {...props} />
    </QueryClientProvider>,
  )
}

describe('InventoryLedgerCard load more (AUT-1454)', () => {
  it('shows no load-more button when everything is loaded', () => {
    renderCard({ hasNextPage: false, onLoadMore: vi.fn() })
    expect(screen.queryByTestId('inventory-ledger-load-more')).toBeNull()
  })

  it('loads the next page when more entries exist', () => {
    const onLoadMore = vi.fn()
    renderCard({ hasNextPage: true, onLoadMore })
    fireEvent.click(screen.getByRole('button', { name: deInventory.ledger.loadMore }))
    expect(onLoadMore).toHaveBeenCalledTimes(1)
  })

  it('disables the button and shows progress while the next page loads', () => {
    renderCard({ hasNextPage: true, isFetchingNextPage: true, onLoadMore: vi.fn() })
    expect(screen.getByRole('button', { name: deInventory.ledger.loadingMore })).toBeDisabled()
  })

  it('shows an error and a retry button when loading more failed', () => {
    const onLoadMore = vi.fn()
    renderCard({ hasNextPage: true, loadMoreFailed: true, onLoadMore })
    expect(screen.getByRole('alert')).toHaveTextContent(deInventory.ledger.loadMoreFailed)
    fireEvent.click(screen.getByRole('button', { name: deInventory.ledger.retryLoadMore }))
    expect(onLoadMore).toHaveBeenCalledTimes(1)
  })

  it('shows no load-more button in the empty state', () => {
    renderCard({ transactions: [], hasNextPage: true, onLoadMore: vi.fn() })
    expect(screen.queryByTestId('inventory-ledger-load-more')).toBeNull()
    expect(screen.getAllByText(deInventory.ledger.noLedgerActivity).length).toBeGreaterThan(0)
  })
})
