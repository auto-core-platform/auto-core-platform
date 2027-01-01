import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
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
      <MemoryRouter>
        <InventoryLedgerCard itemId="item-1" showCost transactions={transactions} isLoading={false} error={null} {...props} />
      </MemoryRouter>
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

describe('InventoryLedgerCard posting date (AUT-4893)', () => {
  it.each([
    ['another day', '2026-12-31', 1],
    ['the day of the booking', '2027-01-05', 0],
    ['no day of its own', null, 0],
  ])('with %s', (_name, postingDate, shown) => {
    const tx = { ...makeTransaction(1), createdAt: '2027-01-04T23:30:00.000Z', posting_date: postingDate } as InventoryTransaction
    renderCard({ transactions: [tx] })
    const dates = screen.queryAllByTestId('ledger-posting-date')
    // Phone list and table.
    expect(dates).toHaveLength(shown * 2)
    dates.forEach((date) => expect(date).toHaveTextContent('Buchungsdatum 31.12.2026'))
    expect(document.body.textContent).toContain('05.01.2027')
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

describe('InventoryLedgerCard receipt reversal (AUT-3127)', () => {
  const receipt = (reference: InventoryTransaction['reference'], extra: Partial<InventoryTransaction> = {}) => ({
    ...makeTransaction(1),
    reference,
    ...extra,
  })
  const manual = { kind: 'MANUAL_RECEIPT', number: null, document_id: null } as const
  const order = { kind: 'PURCHASE_ORDER', number: 'PO-1', document_id: 'po-1' } as const
  const reverseButtons = () => screen.queryAllByRole('button', { name: deInventory.ledger.reverseAction })
  const orderLinks = () => screen.queryAllByRole('link', { name: deInventory.ledger.reverseInOrder })

  it('offers the counter-booking for a manual receipt and asks about the goods receipt', () => {
    renderCard({ canManage: true, transactions: [receipt(manual)] })
    fireEvent.click(reverseButtons()[0])
    expect(screen.getByRole('alertdialog')).toHaveTextContent(deInventory.ledger.reverseReceiptTitle)
  })

  it('links a purchase order receipt to its order instead', () => {
    renderCard({ canManage: true, transactions: [receipt(order)] })
    expect(reverseButtons()).toHaveLength(0)
    expect(orderLinks()[0]).toHaveAttribute('href', '/purchase-orders/po-1')
  })

  it.each([
    ['already reversed', receipt(manual, { reversed_by_transaction_id: 'r-1' })],
    ['a counter-booking', receipt(manual, { quantity: '-1' })],
    ['a customer return', receipt({ kind: 'CREDIT_NOTE', number: 'CN-1', document_id: 'cn-1' })],
  ])('offers nothing for %s', (_name, row) => {
    renderCard({ canManage: true, transactions: [row] })
    expect(reverseButtons()).toHaveLength(0)
    expect(orderLinks()).toHaveLength(0)
  })

  it('offers neither without the right to manage stock', () => {
    renderCard({ canManage: false, transactions: [receipt(manual), { ...receipt(order), id: 'tx-2' }] })
    expect(reverseButtons()).toHaveLength(0)
    expect(orderLinks()).toHaveLength(0)
  })
})

describe('InventoryLedgerCard purchase prices (AUT-3137)', () => {
  const priced = [{ ...makeTransaction(0), cost_basis: '12.50', extended_value: '25.00' } as InventoryTransaction]

  it('WHEN the role may not see purchase prices THEN cost and value are missing from the table and the phone cards', () => {
    renderCard({ showCost: false, transactions: priced })
    expect(screen.queryByRole('columnheader', { name: deInventory.ledger.columns.cost })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: deInventory.ledger.columns.value })).toBeNull()
    expect(screen.queryByText(/12,50|25,00/)).toBeNull()
  })

  it('WHEN the role may see purchase prices THEN cost and value show', () => {
    renderCard({ transactions: priced })
    expect(screen.getByRole('columnheader', { name: deInventory.ledger.columns.cost })).toBeInTheDocument()
    expect(screen.getAllByText(/12,50/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/25,00/).length).toBeGreaterThan(0)
  })
})

describe('InventoryLedgerCard counter handover (AUT-4530)', () => {
  const handover: InventoryTransaction = {
    ...makeTransaction(1),
    type: 'SALE_ISSUE',
    quantity: '-1',
    reference: { kind: 'SALES_DELIVERY', number: 'LS-2026-000001', document_id: 'so-1' },
  }
  const expectOrderLinks = () => {
    const links = screen.getAllByRole('link', { name: 'Lieferschein LS-2026-000001' })
    for (const link of links) expect(link).toHaveAttribute('href', '/sales-orders/so-1')
  }

  it('links the delivery note of a handover to its sales order', () => {
    renderCard({ transactions: [handover] })
    expectOrderLinks()
    expect(screen.getAllByText('Verkaufsausgang')).toHaveLength(2)
    expect(screen.queryByText(deInventory.ledger.saleReturn)).toBeNull()
  })

  it('names a return before billing in table and phone list, with the same link and no counter-booking (AUT-4534)', () => {
    renderCard({ canManage: true, transactions: [{ ...handover, quantity: '1' }] })
    expect(screen.getAllByText(deInventory.ledger.saleReturn)).toHaveLength(2)
    expect(screen.queryByText('Verkaufsausgang')).toBeNull()
    expectOrderLinks()
    expect(screen.queryByRole('button', { name: deInventory.ledger.reverseAction })).toBeNull()
  })
})

describe('InventoryLedgerCard workshop return (AUT-4827)', () => {
  it.each([
    { quantity: '2', shown: 2 },
    { quantity: '-6', shown: 0 },
  ])('names a workshop booking of $quantity a return $shown times (table and phone list)', ({ quantity, shown }) => {
    renderCard({ transactions: [{ ...makeTransaction(1), type: 'WORKSHOP_CONSUMPTION', quantity }] })
    expect(screen.queryAllByText(deInventory.ledger.workshopReturn)).toHaveLength(shown)
  })
})
