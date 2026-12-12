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

describe('InventoryLedgerCard currency format (AUT-1453)', () => {
  it('shows cost and value in the same currency format, negatives included', () => {
    const tx = {
      ...makeTransaction(1),
      cost_basis: '17.0000',
      extended_value: '-51.00',
    } as InventoryTransaction
    renderCard({ transactions: [tx] })
    const text = document.body.textContent ?? ''
    expect(text).toMatch(/€\s17,00/)
    expect(text).toMatch(/-€\s51,00/)
    expect(text).not.toMatch(/17,00\s€/)
  })

  it('keeps up to four decimals for unit cost', () => {
    const tx = { ...makeTransaction(2), cost_basis: '1.2345', extended_value: '1.23' } as InventoryTransaction
    renderCard({ transactions: [tx] })
    expect(document.body.textContent).toMatch(/€\s1,2345/)
  })

  it('shows the missing placeholder when cost is absent', () => {
    const tx = { ...makeTransaction(3), cost_basis: null, extended_value: null } as InventoryTransaction
    renderCard({ transactions: [tx] })
    expect(document.body.textContent).not.toMatch(/€/)
  })
})
