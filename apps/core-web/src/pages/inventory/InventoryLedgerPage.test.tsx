import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { getSelectionPaletteSections } from '@/features/actions/selection-palette-store'
import { accessForRole } from '@/access/test-access'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import InventoryLedgerPage from './InventoryLedgerPage'

registerGermanUiForTests()

const role = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'SALES' }))
const movementSummary = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))

vi.mock('@/api/inventory', () => ({
  useInventoryItem: () => ({
    data: {
      id: 'item-1',
      sku: 'DEMO-SKU',
      name: 'Demo part',
      brand: 'Demo brand',
      price: 12,
      cost_price: 5,
      cost_summary: { average_unit_cost: '7.0000', valued_quantity: '2.000', stock_value: '14.00', last_purchase: null },
      movement_summary: movementSummary.current,
      status: 'OUT_OF_STOCK',
      quantity_available: 0,
      warehouse_location: null,
    },
    isLoading: false,
  }),
  useInventoryStockByLocation: () => ({
    data: [
      {
        location_id: 'bin-1',
        location_code: 'WH-VIE-01-A01',
        location_name: 'A01',
        quantity_on_hand: 3,
        quantity_reserved: 1,
        last_movement_at: '2026-11-21T10:00:00.000Z',
      },
      {
        location_id: 'bin-2',
        location_code: 'WH-VIE-01-A02',
        location_name: 'A02',
        quantity_on_hand: 10,
        quantity_reserved: 0,
        last_movement_at: null,
      },
    ],
    isLoading: false,
    error: null,
  }),
  useInventoryStockOtherSites: () => ({ data: [], isLoading: false, error: null }),
  useMoveInventoryStock: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useInventoryItemBySku: () => ({ data: null, isLoading: false }),
  useInventoryHistory: () => ({
    data: [
      {
        id: 'tx-receipt',
        quantity: '4',
        type: 'PURCHASE_RECEIPT',
        reference_id: 'manual-receipt',
        reference: { kind: 'MANUAL_RECEIPT', number: null, document_id: null },
        created_by_name: null,
        balance_after: '4',
        cost_basis: '5.5',
        extended_value: '22',
        createdAt: '2026-11-20T10:00:00.000Z',
        item: { sku: 'DEMO-SKU', name: 'Demo part' },
        location: { name: 'Fach 1' },
      },
      {
        id: 'tx-adj',
        quantity: '-2',
        type: 'ADJUSTMENT',
        reference_id: 'manual-adjustment',
        reference: { kind: 'MANUAL_ADJUSTMENT', number: null, document_id: null },
        cost_basis: '5.5',
        extended_value: '-11',
        reason: 'BREAKAGE',
        note: 'Heruntergefallen',
        created_by_name: 'Anna Lager',
        balance_after: '2',
        value_source: 'AVG',
        createdAt: '2026-11-21T10:00:00.000Z',
        item: { sku: 'DEMO-SKU', name: 'Demo part' },
        location: { name: 'Fach 1' },
      },
    ],
    isLoading: false,
  }),
  useReceiveInventoryStock: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAdjustInventoryStock: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAdjustmentValuation: () => ({ data: undefined, isLoading: false }),
  useReverseInventoryTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateInventoryItem: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('@/api/locations', () => ({
  useLocations: () => ({ data: [] }),
}))

function LocationSearch() {
  return <span data-testid="location-search">{useLocation().search}</span>
}

function renderPage(search = '?sku=DEMO-SKU') {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/inventory/item-1/ledger${search}`]}>
        <Routes>
          <Route path="/inventory/:itemId/ledger" element={<InventoryLedgerPage />} />
        </Routes>
        <LocationSearch />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('InventoryLedgerPage', () => {
  it('opens the receive dialog with the quantity prefilled from a credit-note link', () => {
    renderPage('?sku=DEMO-SKU&receive=1&quantity=2')
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(screen.getByLabelText(deInventory.dialogs.receiveStock.quantity)).toHaveValue('2')
  })

  it('WHEN figures from before ACP were taken over THEN their card shows, otherwise not', () => {
    const { unmount } = renderPage()
    expect(screen.queryByTestId('inventory-movement-history')).not.toBeInTheDocument()
    unmount()

    movementSummary.current = {
      last_issue: { acp: null, before_acp: '2021-03-14' },
      last_receipt: { acp: null, before_acp: null },
      first_receipt: { acp: null, before_acp: null },
      months: [],
    }
    onTestFinished(() => {
      movementSummary.current = undefined
    })
    renderPage()
    expect(screen.getByTestId('inventory-movement-history')).toHaveTextContent('14.03.2021')
  })

  it('removes the link params once the dialog is closed, so going back does not reopen it', async () => {
    renderPage('?sku=DEMO-SKU&receive=1&quantity=2')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('location-search')).toHaveTextContent(/^\?sku=DEMO-SKU$/)
  })

  it('keeps the prefilled dialog open when the page is mounted a second time', () => {
    function Remountable() {
      const [mount, setMount] = React.useState(0)
      return (
        <>
          <button type="button" onClick={() => setMount((n) => n + 1)}>
            remount
          </button>
          <InventoryLedgerPage key={mount} />
        </>
      )
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/inventory/item-1/ledger?receive=1&quantity=2']}>
          <Routes>
            <Route path="/inventory/:itemId/ledger" element={<Remountable />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'remount', hidden: true }))
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(screen.getByLabelText(deInventory.dialogs.receiveStock.quantity)).toHaveValue('2')
  })

  it.each([
    ['inventoryItem.receive', deInventory.dialogs.receiveStock.quantity],
    ['inventoryItem.adjust', deInventory.dialogs.adjustStock.title],
  ])('opens the dialog of the Strg+K action %s and leaves the URL clean', async (actionId) => {
    renderPage(`?sku=DEMO-SKU&action=${actionId}`)
    expect(await screen.findByRole('dialog')).toBeVisible()
    expect(screen.getByTestId('location-search')).toHaveTextContent(/^\?sku=DEMO-SKU$/)
  })

  it('keeps the receive dialog closed without the receive parameter', () => {
    renderPage()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the purchase figures of the article in Artikelinfo (AUT-3145)', () => {
    renderPage()
    expect(screen.getByTestId('cost-summary')).toHaveTextContent('14,00')
  })

  it('shows Receive, Adjust, and Edit for admins', () => {
    renderPage()
    expect(screen.getByRole('button', { name: deInventory.actions.receive })).toBeVisible()
    expect(screen.getByRole('button', { name: deInventory.actions.adjust })).toBeVisible()
    expect(screen.getByRole('button', { name: deInventory.actions.edit })).toBeEnabled()
  })

  it('opens Umlagern from the header for admins', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deInventory.moveStock.action }))
    expect(screen.getByRole('dialog', { name: deInventory.moveStock.title })).toBeVisible()
  })

  it('publishes Umlagern to Cmd+K for the open article and opens the dialog', () => {
    renderPage()
    const entries = () => getSelectionPaletteSections().flatMap((section) => section.items)
    expect(entries().map((entry) => entry.label)).toEqual(expect.arrayContaining([deInventory.moveStock.action, deInventory.labels.print]))
    act(() => entries().find((entry) => entry.label === deInventory.moveStock.action)?.onSelect())
    expect(screen.getByRole('dialog', { name: deInventory.moveStock.title })).toBeVisible()
  })

  it.each(['ADMIN', 'SALES'] as const)('AUT-3144: %s opens the label of the article from the header', (current) => {
    role.current = current
    onTestFinished(() => {
      role.current = 'ADMIN'
    })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deInventory.labels.print }))
    const dialog = screen.getByRole('dialog', { name: deInventory.labels.title })
    expect(within(dialog).getByText('DEMO-SKU')).toBeVisible()
    expect(within(dialog).getByLabelText(deInventory.labels.count)).toHaveValue('1')
  })

  it('AUT-3144: the Strg+K entry opens the label dialog', () => {
    renderPage()
    const entries = getSelectionPaletteSections().flatMap((section) => section.items)
    act(() => entries.find((entry) => entry.label === deInventory.labels.print)?.onSelect())
    expect(screen.getByRole('dialog', { name: deInventory.labels.title })).toBeVisible()
  })

  it('offers only Umlagern to sales, who hold stock.move but not item management', () => {
    role.current = 'SALES'
    onTestFinished(() => {
      role.current = 'ADMIN'
    })
    renderPage()
    expect(document.querySelector('[data-action-id="inventoryItem.move"]')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deInventory.actions.receive })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deInventory.actions.edit })).not.toBeInTheDocument()
  })

  it('renders ledger table with Kosten, Wert, Grund columns and Gegenbuchung action', () => {
    renderPage()
    const table = screen.getByTestId('inventory-ledger-table')
    expect(table).not.toHaveClass('min-w-[720px]')
    expect(screen.getByRole('columnheader', { name: deInventory.ledger.columns.cost })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: deInventory.ledger.columns.value })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: deInventory.ledger.columns.reason })).toBeInTheDocument()
    expect(screen.getAllByText(/Bruch\/Beschädigung/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/Heruntergefallen/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByRole('button', { name: deInventory.ledger.reverseAction }).length).toBeGreaterThanOrEqual(1)
  })

  it('shows author, note and balance after each booking (AUT-1455)', () => {
    renderPage()
    const rows = within(screen.getByTestId('inventory-ledger-table')).getAllByRole('row')
    const adjRow = rows.find((r) => r.textContent?.includes('Heruntergefallen'))
    const receiptRow = rows.find((r) => r.textContent?.includes('Manuell eingebucht'))
    if (!adjRow || !receiptRow) throw new Error('ledger rows not rendered')

    expect(within(adjRow).getByText('Anna Lager')).toBeVisible()
    expect(within(adjRow).getByText(/Bruch\/Beschädigung — Heruntergefallen/)).toBeVisible()
    expect(within(adjRow).getByTestId('ledger-balance-after')).toHaveTextContent('Bestand 2')
    // No author, no placeholder: the system-booked row shows neither "System" nor "—" for reason.
    expect(within(receiptRow).queryByText(deInventory.ledger.systemUser)).toBeNull()
    expect(within(receiptRow).queryByTestId('ledger-author')).toBeNull()
    expect(within(receiptRow).getByTestId('ledger-balance-after')).toHaveTextContent('Bestand 4')
  })

  it('highlights only the movement named by ?movement= (AUT-1308)', () => {
    renderPage('?movement=tx-adj')
    const marked = document.querySelectorAll('[data-highlighted="true"]')
    // one node per layout: desktop table row and mobile list item
    expect(marked).toHaveLength(2)
    marked.forEach((node) => expect(node).toHaveTextContent(/manual-adjustment|Heruntergefallen/))
  })

  it.each([['?sku=DEMO-SKU', false], ['?movement=unknown', true]])(
    'highlights nothing for %s and hints only for an unknown movement (AUT-1308)',
    (search, hint) => {
      renderPage(search)
      expect(document.querySelector('[data-highlighted="true"]')).toBeNull()
      expect(screen.queryByText(deInventory.ledger.movementNotFound) !== null).toBe(hint)
    },
  )

  it('scrolls to the highlighted movement once, not on every re-render (AUT-1308)', () => {
    const scrollIntoView = vi.fn()
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scrollIntoView
    onTestFinished(() => {
      Element.prototype.scrollIntoView = original
    })
    renderPage('?movement=tx-adj')
    const callsAfterMount = scrollIntoView.mock.calls.length
    expect(callsAfterMount).toBeGreaterThanOrEqual(1)

    // Opening the reverse dialog re-renders the ledger card.
    fireEvent.click(screen.getAllByRole('button', { name: deInventory.ledger.reverseAction })[0])
    expect(scrollIntoView).toHaveBeenCalledTimes(callsAfterMount)
  })
})
