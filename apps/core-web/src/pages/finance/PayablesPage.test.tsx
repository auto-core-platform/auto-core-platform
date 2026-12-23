import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as purchaseListApi from '@/api/purchase-invoice-list'
import * as summaryApi from '@/api/purchase-invoice-summary'
import type { PurchaseInvoice } from '@/api/types'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import PayablesPage from './PayablesPage'

registerGermanUiForTests()

vi.mock('@/api/purchase-invoice-list')
vi.mock('@/api/purchase-invoice-summary')
vi.mock('@/components/purchase-invoices/VendorCombobox', () => ({
  VendorCombobox: ({ onChange }: { onChange: (vendorId: string) => void }) => (
    <button type='button' data-testid='vendor-filter' onClick={() => onChange('vendor-1')}>vendor</button>
  ),
}))

const listState = vi.mocked(purchaseListApi.usePurchaseInvoiceListState)
const vendor = { id: 'vendor-1', name: 'Teile GmbH' }

function bill(overrides: Partial<PurchaseInvoice> = {}): PurchaseInvoice {
  return {
    id: 'bill-1',
    vendor_id: vendor.id,
    vendor,
    vendor_invoice_number: 'ER-100',
    status: 'POSTED',
    invoice_date: '2026-12-01',
    due_date: '2031-12-31',
    skonto_deadline: '2031-12-20',
    // The server's open amount differs from total - paid on purpose: the page must show the server value.
    total_amount: '100.00',
    paid_amount: '40.00',
    open_amount: '55.55',
    lines: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  } as PurchaseInvoice
}

const SUMMARY = {
  open: { count: 3, amount: '1080.00' },
  overdue: { count: 1, amount: '763.20' },
  due_soon: { count: 1, amount: '200.00' },
  skonto: { count: 1, amount: '116.80' },
  pay_week: { count: 2, amount: '963.20' },
}
const summary = vi.mocked(summaryApi.usePurchaseInvoiceSummary)

function mockSummary(state: Record<string, unknown> = { data: SUMMARY, isError: false }) {
  summary.mockReturnValue(state as unknown as ReturnType<typeof summaryApi.usePurchaseInvoiceSummary>)
}

function mockList(bills: PurchaseInvoice[], pageCount = 1) {
  listState.mockReturnValue({
    bills,
    tableProps: { pageCount, isLoading: false, hasUsableData: true },
  } as unknown as ReturnType<typeof purchaseListApi.usePurchaseInvoiceListState>)
}

function Location() {
  const location = useLocation()
  return (
    <>
      <div data-testid='location'>{location.pathname + location.search}</div>
      <div data-testid='location-state'>{JSON.stringify(location.state)}</div>
    </>
  )
}

function renderPage(initial = '/finance/payables') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey='test-user'>
        <DashboardWidgetsProvider userKey='test-user'>
          <MemoryRouter initialEntries={[initial]}>
            <Routes>
              <Route path='*' element={<><PayablesPage /><Location /></>} />
            </Routes>
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => mockSummary())

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('PayablesPage (AUT-2587)', () => {
  it('WHEN bills are open THEN a row shows vendor link, number, due date, server open amount and Skonto deadline', () => {
    mockList([bill()])
    renderPage()
    const row = screen.getAllByRole('row').find((r) => within(r).queryByText('ER-100'))!
    expect(within(row).getByRole('link', { name: 'Teile GmbH' })).toHaveAttribute('href', '/vendors/vendor-1')
    expect(within(row).getByTestId('payable-open-amount')).toHaveTextContent(/55,55/)
    expect(within(row).getByText('31.12.2031')).toBeInTheDocument()
    expect(within(row).getByText('20.12.2031')).toBeInTheDocument()
  })

  it('WHEN the list is requested THEN only posted bills are asked for, whatever the URL says', () => {
    mockList([])
    renderPage('/finance/payables?filter_status=DRAFT')
    const query = listState.mock.calls[0][0]
    expect(query.filters.filter((f) => f.field === 'status')).toEqual([{ field: 'status', value: 'POSTED' }])
  })

  it('WHEN a bill has no Skonto THEN the deadline cell shows a placeholder', () => {
    mockList([bill({ skonto_deadline: null })])
    renderPage()
    expect(screen.queryByText('20.12.2031')).not.toBeInTheDocument()
  })

  it('WHEN the overdue chip is tapped THEN the due filter is set and tapping again clears it', async () => {
    mockList([bill()])
    renderPage()
    const chip = screen.getByTestId('payables-filter-overdue')
    fireEvent.click(chip)
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('filter_due=overdue'))
    await waitFor(() => expect(screen.getByTestId('payables-filter-overdue')).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(screen.getByTestId('payables-filter-overdue'))
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('filter_due'))
  })

  it('WHEN the Skonto chip is tapped THEN the due filter is skonto', async () => {
    mockList([bill()])
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deFinance.payables.filter.skonto }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('filter_due=skonto'))
  })

  it('WHEN no bill is open THEN the empty state is shown', () => {
    mockList([])
    renderPage()
    expect(screen.getByText(deFinance.payables.empty)).toBeInTheDocument()
  })

  it('WHEN a row is clicked THEN the bill opens', () => {
    mockList([bill()])
    renderPage()
    fireEvent.click(screen.getByText('ER-100'))
    expect(screen.getByTestId('location')).toHaveTextContent('/purchase-bills/bill-1')
  })

  it('WHEN "pay this week" is tapped THEN the URL carries it, sorted by date again', async () => {
    mockList([bill()])
    renderPage('/finance/payables?sortField=vendor_invoice_number&sortDirection=desc')
    fireEvent.click(screen.getByRole('button', { name: deFinance.payables.filter.payWeek }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('filter_due=pay_week'))
    expect(screen.getByTestId('location')).toHaveTextContent('sortField=due_date&sortDirection=asc')
  })

  it('WHEN "pay this week" is active THEN each row states its reason', () => {
    mockList([bill({ due_date: '2001-01-31' })])
    renderPage('/finance/payables?filter_due=pay_week')
    expect(screen.getByTestId('payable-reason')).toHaveTextContent(deFinance.payables.reason.overdue)
  })

  it('WHEN another due filter is active THEN there is no reason column', () => {
    mockList([bill()])
    renderPage('/finance/payables?filter_due=overdue')
    expect(screen.queryByTestId('payable-reason')).not.toBeInTheDocument()
  })

  it('WHEN a row of page 2 is clicked THEN the bill carries filter, search, page and list order (AUT-2769)', () => {
    mockList([bill(), bill({ id: 'bill-2', vendor_invoice_number: 'ER-200' })], 2)
    renderPage('/finance/payables?filter_due=skonto&search=ER&page=2')
    fireEvent.click(screen.getByText('ER-100'))
    const { listOrigin } = JSON.parse(screen.getByTestId('location-state').textContent!)
    expect(listOrigin.path).toBe('/finance/payables')
    expect(Object.fromEntries(new URLSearchParams(listOrigin.search))).toMatchObject({
      filter_due: 'skonto', search: 'ER', page: '2',
    })
    expect(listOrigin.ids).toEqual(['bill-1', 'bill-2'])
  })

  it('WHEN page 2 no longer exists (its only bill was paid) THEN the last page is requested', async () => {
    mockList([bill()], 1)
    renderPage('/finance/payables?filter_due=pay_week&page=2')
    await waitFor(() => expect(listState.mock.lastCall![0].page).toBe(1))
    expect(screen.getByTestId('location')).toHaveTextContent('/finance/payables?filter_due=pay_week')
    expect(screen.getByTestId('location')).not.toHaveTextContent('page=')
  })

  it.each([
    ['the due filter', () => fireEvent.click(screen.getByTestId('payables-filter-overdue'))],
    ['the vendor', () => fireEvent.click(screen.getByTestId('vendor-filter'))],
    ['the search', () => fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ER' } })],
  ])('WHEN %s changes on page 2 THEN page 1 is requested', async (_name, change) => {
    mockList([bill()], 2)
    renderPage('/finance/payables?filter_due=pay_week&page=2')
    expect(listState.mock.lastCall![0].page).toBe(2)
    change()
    await waitFor(() => expect(listState.mock.lastCall![0].page).toBe(1))
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('page='))
  })
})

describe('PayablesPage sums (AUT-2767)', () => {
  const tile = (key: string) => screen.getByTestId(`purchase-bill-summary-${key}`)

  it('WHEN the page opens THEN the four server sums are shown and no match sum', () => {
    mockList([bill()])
    renderPage()
    expect(tile('open')).toHaveTextContent(/1\.080,00/)
    expect(tile('overdue')).toHaveTextContent(/763,20/)
    expect(tile('due_soon')).toHaveTextContent(/200,00/)
    expect(tile('skonto')).toHaveTextContent(/116,80/)
    expect(tile('open')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('payables-matches')).not.toBeInTheDocument()
  })

  it('WHEN a tile is clicked THEN its due filter is set with the match sum, and Offen clears it', async () => {
    mockList([bill()])
    renderPage()
    fireEvent.click(tile('skonto'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('filter_due=skonto'))
    await waitFor(() => expect(screen.getByTestId('payables-matches')).toHaveTextContent(/116,80.*1 Rechnung/))
    fireEvent.click(tile('open'))
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('filter_due'))
  })

  it('WHEN "pay this week" is filtered THEN its own server sum is shown and no tile is pressed', () => {
    mockList([bill()])
    renderPage('/finance/payables?filter_due=pay_week')
    expect(screen.getByTestId('payables-matches')).toHaveTextContent(/963,20.*2 Rechnungen/)
    for (const key of ['open', 'overdue', 'due_soon', 'skonto']) expect(tile(key)).toHaveAttribute('aria-pressed', 'false')
  })

  it('WHEN the active tile is clicked again THEN the filter is cleared', async () => {
    mockList([bill()])
    renderPage('/finance/payables?filter_due=overdue')
    fireEvent.click(tile('overdue'))
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('filter_due'))
  })

  it('WHEN a vendor is filtered THEN the sums are asked for that vendor and the match sum is the open one', () => {
    mockList([bill()])
    renderPage('/finance/payables?filter_vendorId=vendor-1')
    expect(summary).toHaveBeenLastCalledWith({ vendorId: 'vendor-1', search: undefined })
    expect(screen.getByTestId('payables-matches')).toHaveTextContent(/1\.080,00.*3 Rechnungen/)
  })

  it('WHEN the sums of the previous vendor are still shown THEN no match sum is claimed', () => {
    mockSummary({ data: SUMMARY, isError: false, isPlaceholderData: true })
    mockList([bill()])
    renderPage('/finance/payables?filter_vendorId=vendor-1')
    expect(screen.queryByTestId('payables-matches')).not.toBeInTheDocument()
  })

  it('WHEN the sums fail THEN a short message replaces the tiles and the list stays', () => {
    mockSummary({ data: undefined, isError: true })
    mockList([bill()])
    renderPage('/finance/payables?filter_due=overdue')
    expect(screen.getByText(deFinance.purchaseBills.list.summary.loadFailed)).toBeInTheDocument()
    expect(screen.queryByTestId('payables-matches')).not.toBeInTheDocument()
    expect(screen.getByText('ER-100')).toBeInTheDocument()
  })
})
