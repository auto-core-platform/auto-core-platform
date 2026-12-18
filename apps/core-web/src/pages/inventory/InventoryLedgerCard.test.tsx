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

describe('InventoryLedgerCard compact rows (AUT-2562)', () => {
  it('WHEN an entry has no reason and no author THEN no "Grund"/"Von" line and no placeholder renders', () => {
    renderCard({ transactions: [makeTransaction(1)] })
    const mobile = screen.getByTestId('inventory-ledger-mobile-list')
    expect(mobile.textContent).not.toContain(`${deInventory.ledger.columns.reason}:`)
    expect(mobile.textContent).not.toContain(`${deInventory.ledger.columns.by}:`)
    expect(screen.queryByText(deInventory.ledger.systemUser)).toBeNull()
  })

  it('WHEN a location name already contains its code THEN the code is shown once', () => {
    const tx = { ...makeTransaction(2), location: { code: 'VIE-TOTE-03', name: 'VIE-TOTE-03' } } as InventoryTransaction
    renderCard({ transactions: [tx] })
    expect(screen.queryByText(/VIE-TOTE-03 — VIE-TOTE-03/)).toBeNull()
    expect(screen.getAllByText('VIE-TOTE-03').length).toBeGreaterThan(0)
  })
})

describe('InventoryLedgerCard empty values (AUT-2562)', () => {
  it('WHEN cost, value, reference, balance and location are missing THEN no dash placeholder renders', () => {
    const bare = {
      id: 'tx-bare',
      quantity: '1',
      type: 'ADJUSTMENT',
      createdAt: '2026-01-01T10:00:00.000Z',
      item: { sku: 'SKU', name: 'Part' },
    } as InventoryTransaction
    renderCard({ transactions: [bare] })
    expect(screen.queryByText('—')).toBeNull()
    const mobile = screen.getByTestId('inventory-ledger-mobile-list')
    expect(mobile.textContent).not.toContain('—')
    expect(mobile.textContent).not.toContain(`${deInventory.ledger.columns.cost}:`)
    expect(mobile.textContent).not.toContain(`${deInventory.ledger.columns.location}:`)
    expect(screen.queryByTestId('ledger-balance-after')).toBeNull()
  })
})
