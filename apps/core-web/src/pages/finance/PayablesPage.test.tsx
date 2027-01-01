import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as purchaseListApi from '@/api/purchase-invoice-list'
import * as summaryApi from '@/api/purchase-invoice-summary'
import type { PurchaseInvoice } from '@/api/types'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import { formatLocalDateInZone } from '@/lib/format/timezone'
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
  held: { count: 0, amount: '0.00' },
}
const summary = vi.mocked(summaryApi.usePurchaseInvoiceSummary)

function mockSummary(state: Record<string, unknown> = { data: SUMMARY, isError: false }) {
  summary.mockReturnValue(state as unknown as ReturnType<typeof summaryApi.usePurchaseInvoiceSummary>)
}

/** Calendar day in Europe/Vienna shifted by `offsetDays`. */
function viennaDay(offsetDays: number): string {
  const date = new Date(`${formatLocalDateInZone(new Date(), 'Europe/Vienna')}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

function skontoCell(overrides: Partial<PurchaseInvoice>) {
  mockList([bill({ skonto_percent: '2.00', skonto_amount: '60.00', paid_amount: '0.00', ...overrides })])
  renderPage()
  return screen.getByTestId('payable-skonto')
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

  it('WHEN a bill is held in part THEN the row shows reason, held amount and payable rest, and dates stay (AUT-4911)', () => {
    mockList([
      bill({ open_amount: '1000.00', hold: { reason: 'WRONG_PRICE', note: null, until: null, held_amount: '200.00', payable_amount: '800.00' } }),
    ])
    renderPage()
    const row = screen.getAllByRole('row').find((r) => within(r).queryByText('ER-100'))!
    const mark = within(row).getByTestId('purchase-bill-hold-mark')
    expect(mark).toHaveTextContent(deFinance.purchaseBills.hold.reasons.WRONG_PRICE)
    expect(mark).toHaveTextContent(/200,00/)
    expect(within(row).getByTestId('payable-open-amount')).toHaveTextContent(/1\.000,00/)
    expect(within(row).getByTestId('purchase-bill-payable-rest')).toHaveTextContent(/800,00/)
    expect(within(row).getByText('31.12.2031')).toBeInTheDocument()
    expect(within(row).getByText('20.12.2031')).toBeInTheDocument()
  })

  it('WHEN bills are held THEN their sum stands apart and one tap lists only them (AUT-4911)', async () => {
    mockSummary({ data: { ...SUMMARY, held: { count: 2, amount: '350.00' } }, isError: false })
    mockList([bill()])
    renderPage()
    const held = screen.getByTestId('payables-held')
    expect(held).toHaveTextContent(/350,00.*\(2\)/)
    fireEvent.click(held)
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('filter_hold=active'))
    await waitFor(() => expect(screen.getByTestId('payables-held')).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(screen.getByTestId('payables-held'))
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('filter_hold'))
  })

  it('WHEN no bill is held THEN there is no sum for it', () => {
    mockList([bill()])
    renderPage()
    expect(screen.queryByTestId('payables-held')).not.toBeInTheDocument()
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

  it.each([
    ['today', 0, deFinance.payables.skonto.today],
    ['tomorrow', 1, deFinance.payables.skonto.tomorrow],
  ])('WHEN the Skonto deadline is %s THEN rate and server amount are shown and the day is named', (urgency, offset, word) => {
    const cell = skontoCell({ skonto_deadline: viennaDay(offset) })
    expect(cell).toHaveTextContent(/2\s%.*=\s*.*60,00/)
    expect(cell).toHaveTextContent(word)
    expect(cell).toHaveAttribute('data-urgency', urgency)
    expect(cell).toHaveClass('font-semibold')
  })

  it.each([7, 8])('WHEN the Skonto deadline is in %i days THEN rate and amount are shown without highlight', (offset) => {
    const cell = skontoCell({ skonto_deadline: viennaDay(offset) })
    expect(cell).toHaveTextContent(/2\s%.*=\s*.*60,00/)
    expect(cell).toHaveAttribute('data-urgency', 'running')
    expect(cell).not.toHaveClass('font-semibold')
  })

  it('WHEN the Skonto deadline was yesterday THEN the cell is grey, says expired and shows no amount', () => {
    const cell = skontoCell({ skonto_deadline: viennaDay(-1), skonto_amount: null })
    expect(cell).toHaveTextContent(deFinance.payables.skonto.expired)
    expect(cell).toHaveClass('text-muted-foreground')
    expect(cell).not.toHaveTextContent('€')
  })

  it('WHEN a bill with a running deadline is part paid THEN the cell says that no Skonto is left', () => {
    const cell = skontoCell({ skonto_deadline: viennaDay(5), skonto_amount: null, paid_amount: '40.00' })
    expect(cell).toHaveTextContent(deFinance.payables.skonto.partPaid)
    expect(cell).not.toHaveTextContent('€')
  })

  it('WHEN the phone sort switch is tapped THEN the Skonto sort cycles ascending, descending, default', async () => {
    mockList([bill()])
    renderPage()
    const button = () => screen.getByTestId('payables-sort-skonto')
    fireEvent.click(button())
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('sortField=skonto_deadline&sortDirection=asc'))
    fireEvent.click(button())
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('sortField=skonto_deadline&sortDirection=desc'))
    fireEvent.click(button())
    await waitFor(() => expect(button()).toHaveAttribute('aria-pressed', 'false'))
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('skonto_deadline'))
  })

  it('WHEN a sorted list has several pages THEN the CSV button asks for all of them', () => {
    const exportAllRows = vi.fn(() => Promise.resolve({ rows: [], capped: false }))
    listState.mockReturnValue({
      bills: [bill()],
      exportAllRows,
      tableProps: { pageCount: 2, isLoading: false },
    } as unknown as ReturnType<typeof purchaseListApi.usePurchaseInvoiceListState>)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.exportCsv }))
    expect(exportAllRows).toHaveBeenCalledWith(2000)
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
