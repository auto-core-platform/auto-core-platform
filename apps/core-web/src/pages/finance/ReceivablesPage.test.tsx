import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequirePermission } from '@/access/RequirePermission'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { fetchCursorListPage } from '@/api/cursor-list-fetch'
import { mockListLayout } from '@/components/data-table/data-table-infinite-test-utils'
import { triggerBlobDownload } from '@/lib/download'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import ReceivablesPage from './ReceivablesPage'

const session = vi.hoisted(() => ({
  role: 'ACCOUNTING' as FixtureRole,
  bankReconciliationEnabled: false,
  digest: 'tenant-a' as string | undefined,
}))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/cursor-list-fetch', () => ({ fetchCursorListPage: vi.fn(), fetchCursorListCount: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
  useRetryAccess: vi.fn(),
}))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { bankReconciliationEnabled: session.bankReconciliationEnabled } }),
}))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => session.digest,
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
  useScopeHandshakeBlocking: () => false,
  useScopeExplicitRefreshRequired: () => false,
}))

const savedViews = vi.hoisted(() => ({ addSavedView: vi.fn() }))

vi.mock('@/features/saved-views/SavedViewsProvider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/saved-views/SavedViewsProvider')>()
  return {
    ...actual,
    useSavedViews: () => ({
      savedViews: [],
      isLoading: false,
      isOfflineError: false,
      addSavedView: savedViews.addSavedView,
      renameSavedView: vi.fn(),
      removeSavedView: vi.fn(),
      shareSavedView: vi.fn(),
      copySavedView: vi.fn(),
      renamingView: null,
      requestRename: vi.fn(),
      cancelRename: vi.fn(),
    }),
  }
})

const t = deFinance.receivables
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'

function invoice(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    invoiceNumber: `RE-${id}`,
    status: 'ISSUED',
    invoiceDate: '2026-11-02',
    dueDate: '2026-11-20',
    customerId: CUSTOMER_ID,
    customerName: 'Muster GmbH',
    customerType: 'COMPANY',
    legalEntityId: null,
    legalEntityName: null,
    siteId: null,
    siteName: null,
    currency: 'EUR',
    gross: '1000.00',
    credited: '0.00',
    paid: '0.00',
    outstanding: '700.00',
    daysOverdue: 12,
    bucket: 'DAYS_1_30',
    lastPaymentDate: null,
    paymentUnderReview: false,
    overpayment: false,
    ...overrides,
  }
}

function summaryOf(total: string, overdue: string, count: number, bucket = 'DAYS_1_30') {
  return {
    referenceDate: '2026-12-05',
    totalOutstanding: total,
    totalOverdue: overdue,
    invoiceCount: count,
    nonEurInvoiceCount: 0,
    buckets: [
      { bucket: 'NOT_DUE', invoiceCount: 0, outstanding: '0.00' },
      { bucket, invoiceCount: count, outstanding: total },
      { bucket: 'DAYS_91_PLUS', invoiceCount: 0, outstanding: '0.00' },
    ],
  }
}

const listPage = (rows: unknown[], totalCount = rows.length) => ({
  data: rows,
  meta: { nextCursor: null, hasNextPage: false, limit: 50, totalCount },
})

function LocationProbe() {
  const location = useLocation()
  return <output data-testid='location'>{`${location.pathname}${location.search}`}</output>
}

function renderPage(initial = '/finance/receivables') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initial]}>
        <LocationProbe />
        <Routes>
          <Route
            path='/finance/receivables'
            element={
              <RequirePermission anyOf={['finance.receivables.read']}>
                <ReceivablesPage />
              </RequirePermission>
            }
          />
          <Route path='/sales/invoices/:id' element={<h1>Rechnung offen</h1>} />
          <Route path='/customers/:id' element={<h1>Kunde offen</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function calls(mock: unknown) {
  return vi.mocked(mock as typeof fetchWithAuth).mock.calls.map((call) => String(call[0]))
}

let restoreLayout: () => void

beforeEach(() => {
  restoreLayout = mockListLayout()
  session.role = 'ACCOUNTING'
  session.bankReconciliationEnabled = false
  session.digest = 'tenant-a'
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(fetchCursorListPage).mockReset()
  vi.mocked(triggerBlobDownload).mockReset()
  vi.mocked(fetchWithAuth).mockImplementation((url) => {
    const target = String(url)
    if (target.includes('/export.csv')) return Promise.resolve(new Response('csv', { status: 200 }))
    return Promise.resolve(new Response(JSON.stringify(summaryOf('700.00', '700.00', 1))))
  })
  vi.mocked(fetchCursorListPage).mockResolvedValue(listPage([invoice('a')]) as never)
})

afterEach(() => {
  restoreLayout()
  cleanup()
})

describe('ReceivablesPage', () => {
  it('shows the header figures from /summary, not the sum of the loaded rows', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(summaryOf('99999.00', '88888.00', 40)))),
    )
    renderPage()
    await waitFor(() => expect(screen.getByTestId('receivables-total-outstanding')).toHaveTextContent(/99\.999,00/))
    expect(screen.getByTestId('receivables-total-overdue')).toHaveTextContent(/88\.888,00/)
    expect(await screen.findByText('RE-a')).toBeInTheDocument()
    expect(calls(fetchWithAuth).some((url) => url.startsWith('/api/finance/receivables/summary'))).toBe(true)
  })

  it('filters list and header by a clicked bucket and puts it in the URL', async () => {
    renderPage()
    await screen.findByText('RE-a')
    vi.mocked(fetchWithAuth).mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(summaryOf('450.00', '450.00', 1)))),
    )
    fireEvent.click(screen.getByTestId('receivables-bucket-DAYS_1_30'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('bucket=DAYS_1_30'))
    expect(screen.getByTestId('receivables-bucket-DAYS_1_30')).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() =>
      expect(calls(fetchCursorListPage).some((url) => url.includes('bucket=DAYS_1_30'))).toBe(true),
    )
    await waitFor(() => expect(screen.getByTestId('receivables-total-outstanding')).toHaveTextContent(/450,00/))
    expect(calls(fetchWithAuth).some((url) => url.includes('/summary') && url.includes('bucket=DAYS_1_30'))).toBe(true)
  })

  it('reads filter and sort from the URL (saved view link) and requests them', async () => {
    renderPage('/finance/receivables?overdueOnly=true&minOutstanding=100&customerType=COMPANY&sortField=outstanding&sortDirection=desc')
    await screen.findByText('RE-a')
    const listUrl = calls(fetchCursorListPage)[0]
    expect(listUrl).toContain('overdueOnly=true')
    expect(listUrl).toContain('minOutstanding=100')
    expect(listUrl).toContain('customerType=COMPANY')
    expect(listUrl).toContain('sortField=outstanding')
    expect(listUrl).toContain('sortDirection=desc')
    expect(screen.getByRole('button', { name: t.filters.overdueOnly })).toHaveAttribute('aria-pressed', 'true')
  })

  it('writes the overdue toggle and a valid amount into the URL, and rejects an invalid amount', async () => {
    renderPage()
    await screen.findByText('RE-a')
    fireEvent.click(screen.getByRole('button', { name: t.filters.overdueOnly }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('overdueOnly=true'))
    const amount = screen.getByLabelText(t.filters.minOutstanding)
    fireEvent.change(amount, { target: { value: 'abc' } })
    expect(screen.getByRole('alert')).toHaveTextContent(t.filters.invalidAmount)
    fireEvent.change(amount, { target: { value: '250,50' } })
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('minOutstanding=250.50'))
  })

  it('saves the current filter and sort as a view that reopens the same list', async () => {
    savedViews.addSavedView.mockResolvedValue({ created: true })
    renderPage('/finance/receivables?bucket=DAYS_31_60&sortField=outstanding&sortDirection=desc')
    await screen.findByText('RE-a')
    fireEvent.click(screen.getByRole('button', { name: deCommon.savedViews.saveAria.replace('{{title}}', t.saveViewTitle) }))
    fireEvent.click(await screen.findByRole('button', { name: /speichern/i }))
    await waitFor(() => expect(savedViews.addSavedView).toHaveBeenCalledTimes(1))
    const href = savedViews.addSavedView.mock.calls[0][0].href as string
    expect(href).toContain('/finance/receivables?')
    expect(href).toContain('bucket=DAYS_31_60')
    expect(href).toContain('sortField=outstanding')
    expect(href).toContain('sortDirection=desc')
  })

  it('downloads the CSV of exactly the filtered rows', async () => {
    renderPage('/finance/receivables?bucket=DAYS_1_30&overdueOnly=true')
    await screen.findByText('RE-a')
    fireEvent.click(await screen.findByRole('button', { name: t.export }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledTimes(1))
    const exportUrl = calls(fetchWithAuth).find((url) => url.includes('/export.csv'))
    expect(exportUrl).toContain('bucket=DAYS_1_30')
    expect(exportUrl).toContain('overdueOnly=true')
  })

  it('shows the bank link only when the bank flag is on and the role may use the reconciliation', async () => {
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.queryByRole('link', { name: t.bankLink })).not.toBeInTheDocument()
    cleanup()
    session.bankReconciliationEnabled = true
    session.role = 'ACCOUNTING'
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.queryByRole('link', { name: t.bankLink })).not.toBeInTheDocument()
    cleanup()
    session.role = 'ADMIN'
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.getByRole('link', { name: t.bankLink })).toHaveAttribute('href', '/finance/bank-reconciliation')
  })

  it('clears the list when the tenant is switched', async () => {
    const view = renderPage()
    await screen.findByText('RE-a')
    vi.mocked(fetchCursorListPage).mockReturnValue(new Promise(() => undefined) as never)
    session.digest = 'tenant-b'
    view.rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/finance/receivables']}>
          <ReceivablesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.queryByText('RE-a')).not.toBeInTheDocument())
  })

  it('shows the no-access state to a role without the permission and loads nothing', async () => {
    session.role = 'SALES'
    renderPage()
    expect(await screen.findByText(deCommon.access.none)).toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(fetchCursorListPage).not.toHaveBeenCalled()
  })

  it('renders no dunning column or action', async () => {
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.queryByText(/mahn/i)).not.toBeInTheDocument()
  })

  it('shows the empty state and the error state with a retry', async () => {
    vi.mocked(fetchCursorListPage).mockResolvedValue(listPage([]) as never)
    renderPage()
    expect(await screen.findByText(t.empty)).toBeInTheDocument()
    cleanup()
    vi.mocked(fetchCursorListPage).mockRejectedValue(new Error('boom'))
    renderPage()
    expect(await screen.findByRole('button', { name: /erneut/i })).toBeInTheDocument()
  })

  it('lists customers on the Kunden tab and opens that customer\'s invoices', async () => {
    vi.mocked(fetchCursorListPage).mockResolvedValue({
      data: [
        {
          customerId: CUSTOMER_ID,
          customerName: 'Muster GmbH',
          customerType: 'COMPANY',
          openTotal: '700.00',
          overdueTotal: '700.00',
          oldestDueDate: '2026-11-20',
          invoiceCount: 1,
          nonEurInvoiceCount: 0,
          buckets: { notDue: '0.00', days1To30: '700.00', days31To60: '0.00', days61To90: '0.00', days91Plus: '0.00' },
        },
      ],
      meta: { nextCursor: null, hasNextPage: false, limit: 50 },
    } as never)
    renderPage('/finance/receivables?tab=customers')
    const row = (await screen.findAllByText('Muster GmbH'))[0]
    expect(calls(fetchCursorListPage)[0]).toContain('/api/finance/receivables/customers?')
    fireEvent.click(within(row.closest('tr, li') as HTMLElement).getByText(/700,00/, { selector: 'span.font-medium' }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`customerId=${CUSTOMER_ID}`))
    expect(screen.getByTestId('location')).not.toHaveTextContent('tab=customers')
  })
})
