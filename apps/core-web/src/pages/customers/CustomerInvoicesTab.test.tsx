import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { receivablesKeys } from '@/api/receivables'
import { formatCurrency } from '@/lib/utils'
import { deCustomers } from '@/test/de-customers'
import { CustomerInvoicesTab } from './CustomerInvoicesTab'
import type { CustomerDetailResponse } from './customer-detail-model'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => undefined,
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
}))
let mockRole: Parameters<typeof accessForRole>[0] = 'ACCOUNTING'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockRole) }))
let mockMobile = false
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mockMobile }))

const t = deCustomers.detail
const invoice = (id: string, number: string, total: string) => ({
  id,
  invoice_number: number,
  status: 'ISSUED' as const,
  date: '2026-01-10T12:00:00.000Z',
  due_date: '2026-01-24T12:00:00.000Z',
  total_gross: total,
})
const openItem = (id: string, number: string, outstanding: string, dueDate: string, daysOverdue: number) => ({
  id,
  invoiceNumber: number,
  status: 'ISSUED',
  invoiceDate: '2026-01-10',
  dueDate,
  currency: 'EUR',
  gross: '500.00',
  outstanding,
  daysOverdue,
})

const customer = {
  id: 'cust-1',
  invoices: [invoice('inv-paid', 'RE-1', '100'), invoice('inv-later', 'RE-2', '500')],
  invoices_meta: { page: 1, pageSize: 20, totalCount: 3, pageCount: 1, hasMore: true },
} as unknown as CustomerDetailResponse

const notDue = openItem('inv-later', 'RE-2', '200.00', '2026-03-01', 0)
/** Older than the loaded history page. */
const overdueOld = openItem('inv-old', 'RE-0', '300.00', '2026-02-01', 12)

/** `toHaveTextContent` collapses the no-break space of the element, so collapse it in the expectation too. */
const money = (value: number) => formatCurrency(value).replace(/\s/g, ' ')

const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response

function mockLedger({ items = [notDue, overdueOld], fail = false }: { items?: unknown[]; fail?: boolean } = {}) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    if (fail) return reply({}, false)
    const path = String(url)
    if (path.startsWith('/api/finance/receivables/summary')) {
      return reply({ totalOutstanding: items.length ? '500.00' : '0.00', totalOverdue: items.length ? '300.00' : '0.00' })
    }
    return reply({ data: items, meta: { nextCursor: null, hasNextPage: false, limit: 50 } })
  })
}

/** The app keeps queries fresh for five minutes; the tab must not rely on a shorter time. */
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } } })

function renderTab(value: CustomerDetailResponse = customer, client = newClient()) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CustomerInvoicesTab customer={value} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const rowNumbers = () =>
  screen
    .getAllByRole('button', { name: /öffnen$/ })
    .map((row) => row.getAttribute('aria-label')!.replace(/^Rechnung (.+) öffnen$/, '$1'))

describe('CustomerInvoicesTab (AUT-2824)', () => {
  beforeEach(() => {
    mockRole = 'ACCOUNTING'
    mockMobile = false
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('shows open amounts and due dates with overdue rows first and the totals of the header badge', async () => {
    mockLedger()
    renderTab()

    const totals = await screen.findByTestId('customer-invoices-totals')
    expect(totals).toHaveTextContent(`${t.invoices.openTotal}${money(500)}`)
    expect(totals).toHaveTextContent(`${t.invoices.overdueTotal}${money(300)}`)
    expect(rowNumbers()).toEqual(['RE-0', 'RE-2', 'RE-1'])
    const [overdueRow, openRow, paidRow] = screen.getAllByRole('button', { name: /öffnen$/ })
    expect(overdueRow).toHaveTextContent(t.invoices.overdue)
    expect(overdueRow).toHaveClass('border-l-destructive')
    expect(overdueRow).toHaveTextContent('01.02.2026')
    expect(overdueRow).toHaveTextContent(money(300))
    expect(openRow).not.toHaveTextContent(t.invoices.overdue)
    expect(paidRow).toHaveTextContent('24.01.2026')
    expect(paidRow).toHaveTextContent('—')
  })

  it('narrows to the open invoices with one click and back', async () => {
    mockLedger()
    renderTab()

    const toggle = await screen.findByRole('button', { name: t.invoices.onlyOpen })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(rowNumbers()).toEqual(['RE-0', 'RE-2'])
    expect(screen.queryByRole('button', { name: t.tables.invoicesLoadMore })).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(rowNumbers()).toEqual(['RE-0', 'RE-2', 'RE-1'])
  })

  it('says that nothing is open', async () => {
    mockLedger({ items: [] })
    renderTab()

    fireEvent.click(await screen.findByRole('button', { name: t.invoices.onlyOpen }))
    expect(screen.getByText(t.invoices.noOpen)).toBeInTheDocument()
    expect(screen.getByTestId('customer-invoices-totals')).toHaveTextContent(money(0))
  })

  it('loads every page of open items before showing them', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const path = String(url)
      if (path.includes('/summary')) return reply({ totalOutstanding: '500.00', totalOverdue: '300.00' })
      const second = path.includes('cursor=next')
      return reply({
        data: [second ? overdueOld : notDue],
        meta: { nextCursor: second ? null : 'next', hasNextPage: !second, limit: 50 },
      })
    })
    renderTab()

    await screen.findByTestId('customer-invoices-totals')
    expect(rowNumbers()).toEqual(['RE-0', 'RE-2', 'RE-1'])
    // All three of three invoices show, so there is nothing more to load.
    expect(screen.queryByRole('button', { name: t.tables.invoicesLoadMore })).not.toBeInTheDocument()
  })

  it('reloads rows and total together after a booking', async () => {
    mockLedger()
    const client = newClient()
    renderTab(customer, client)
    await screen.findByTestId('customer-invoices-totals')

    mockLedger({ items: [] })
    await client.invalidateQueries({ queryKey: receivablesKeys.all })

    await waitFor(() => expect(screen.getByTestId('customer-invoices-totals')).toHaveTextContent(money(0)))
    await waitFor(() => expect(rowNumbers()).toEqual(['RE-1', 'RE-2']))
    expect(screen.queryByText(t.invoices.overdue)).not.toBeInTheDocument()
  })

  it('reads rows and total again when the tab is opened again', async () => {
    mockLedger({ items: [] })
    const client = newClient()
    const first = renderTab(customer, client)
    await screen.findByTestId('customer-invoices-totals')
    first.unmount()

    mockLedger()
    renderTab(customer, client)

    await waitFor(() => expect(rowNumbers()).toEqual(['RE-0', 'RE-2', 'RE-1']))
    await waitFor(() => expect(screen.getByTestId('customer-invoices-totals')).toHaveTextContent(money(500)))
  })

  it('keeps the history and offers a reload when the open amounts fail', async () => {
    mockLedger({ fail: true })
    renderTab()

    expect(await screen.findByRole('alert')).toHaveTextContent(t.invoices.openLoadFailed)
    expect(rowNumbers()).toEqual(['RE-1', 'RE-2'])
    expect(screen.queryByRole('button', { name: t.invoices.onlyOpen })).not.toBeInTheDocument()
    expect(screen.queryByTestId('customer-invoices-totals')).not.toBeInTheDocument()

    mockLedger()
    fireEvent.click(screen.getByRole('button', { name: t.invoices.retry }))
    await waitFor(() => expect(rowNumbers()).toEqual(['RE-0', 'RE-2', 'RE-1']))
  })

  it('requests nothing and shows only due dates without the finance permission', () => {
    mockRole = 'SALES'
    renderTab()

    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(screen.getByRole('columnheader', { name: t.invoices.due })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: t.invoices.open })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.invoices.onlyOpen })).not.toBeInTheDocument()
    expect(screen.queryByText(t.invoices.overdue)).not.toBeInTheDocument()
  })

  it('shows no due date for a draft without a set date or a cancelled invoice', () => {
    mockRole = 'SALES'
    renderTab({
      ...customer,
      invoices: [
        { ...invoice('d', 'RE-D', '1'), status: 'DRAFT' },
        { ...invoice('c', 'RE-C', '1'), status: 'CANCELLED' },
      ],
    } as unknown as CustomerDetailResponse)

    expect(screen.queryByText('24.01.2026')).not.toBeInTheDocument()
  })

  it('shows cards with number, due date and open amount on a phone', async () => {
    mockMobile = true
    mockLedger()
    renderTab()

    await screen.findByTestId('customer-invoices-totals')
    const [first] = within(screen.getByTestId('customer-invoices-mobile-list')).getAllByRole('link')
    expect(first).toHaveAttribute('href', '/sales/invoices/inv-old')
    expect(first).toHaveTextContent('RE-0')
    expect(first).toHaveTextContent('01.02.2026')
    expect(first).toHaveTextContent(`${t.invoices.open}${money(300)}`)
  })
})
