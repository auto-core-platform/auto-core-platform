import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useLayoutEffect } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequirePermission } from '@/access/RequirePermission'
import { formatDateShort } from '@/lib/format'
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
  sites: [] as { id: string; code: string; name: string; legalEntityId: string; legalEntityName: string }[],
}))

vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: session.sites }),
  useSiteDirectory: () => ({ data: session.sites }),
}))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/cursor-list-fetch', () => ({ fetchCursorListPage: vi.fn(), fetchCursorListCount: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
// One object per role, as the real hook memoizes it: the customer columns are rebuilt when it changes.
const accessByRole = vi.hoisted(() => new Map<string, unknown>())
vi.mock('@/access/use-access', () => ({
  useAccess: () => {
    if (!accessByRole.has(session.role)) accessByRole.set(session.role, accessForRole(session.role))
    return accessByRole.get(session.role)
  },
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

/** Runs once the search stands in the URL on screen, before the effects of that render. */
const searchShown = { run: () => undefined as unknown }

function LocationProbe() {
  const location = useLocation()
  const hasSearch = location.search.includes('search=')
  useLayoutEffect(() => {
    if (hasSearch) searchShown.run()
  }, [hasSearch])
  return <output data-testid='location'>{`${location.pathname}${location.search}`}</output>
}

function pageTree(initial: string, client: QueryClient) {
  return (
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
    </QueryClientProvider>
  )
}

function renderPage(initial = '/finance/receivables', client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(pageTree(initial, client))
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
  session.sites = []
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(fetchCursorListPage).mockReset()
  vi.mocked(triggerBlobDownload).mockReset()
  vi.mocked(fetchWithAuth).mockImplementation((url) => {
    const target = String(url)
    if (target.endsWith('/deposits') || target.endsWith('/advances')) return Promise.resolve(new Response(JSON.stringify({ items: [] })))
    if (target.includes('/export.csv')) return Promise.resolve(new Response('csv', { status: 200 }))
    return Promise.resolve(new Response(JSON.stringify(summaryOf('700.00', '700.00', 1))))
  })
  vi.mocked(fetchCursorListPage).mockResolvedValue(listPage([invoice('a')]) as never)
})

afterEach(() => {
  restoreLayout()
  cleanup()
})

const VIENNA = { id: '33333333-3333-4333-8333-333333333333', code: 'W', name: 'Wien', legalEntityId: '44444444-4444-4444-8444-444444444444', legalEntityName: 'Auto Wien GmbH' }
const GRAZ = { id: '55555555-5555-4555-8555-555555555555', code: 'G', name: 'Graz', legalEntityId: '66666666-6666-4666-8666-666666666666', legalEntityName: 'Auto Graz GmbH' }

async function choose(filterName: string, option: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: filterName }), { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

describe('ReceivablesPage site and company (AUT-4213)', () => {
  it('offers no filter and no column with one site', async () => {
    session.sites = [VIENNA]
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.queryByRole('combobox', { name: t.filters.site })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: t.filters.company })).not.toBeInTheDocument()
    expect(screen.queryByText(t.columns.site)).not.toBeInTheDocument()
    expect(screen.queryByText(t.columns.company)).not.toBeInTheDocument()
  })

  it('offers only the site when both sites belong to one company', async () => {
    session.sites = [VIENNA, { ...GRAZ, legalEntityId: VIENNA.legalEntityId, legalEntityName: VIENNA.legalEntityName }]
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.getByRole('combobox', { name: t.filters.site })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: t.filters.company })).not.toBeInTheDocument()
  })

  it('names site and company per row and says the sums cover all sites', async () => {
    session.sites = [VIENNA, GRAZ]
    vi.mocked(fetchCursorListPage).mockResolvedValue(
      listPage([invoice('a', { siteName: GRAZ.name, legalEntityName: GRAZ.legalEntityName })]) as never,
    )
    renderPage()
    await screen.findByText('RE-a')
    expect(await screen.findByText(GRAZ.name)).toBeInTheDocument()
    expect(screen.getByText(GRAZ.legalEntityName)).toBeInTheDocument()
    expect(screen.getByTestId('site-scope-note')).toHaveTextContent(deCommon.siteScope.all)
  })

  it.each([
    { filterName: t.filters.site, option: GRAZ.name, param: `siteId=${GRAZ.id}` },
    { filterName: t.filters.company, option: GRAZ.legalEntityName, param: `legalEntityId=${GRAZ.legalEntityId}` },
  ])('writes $filterName into the URL, list, sums, customers and CSV', async ({ filterName, option, param }) => {
    session.sites = [VIENNA, GRAZ]
    renderPage()
    await screen.findByText('RE-a')
    await choose(filterName, option)
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(param))
    await waitFor(() => expect(calls(fetchCursorListPage).at(-1)).toContain(param))
    await waitFor(() => expect(calls(fetchWithAuth).some((url) => url.includes(`/summary?${param}`))).toBe(true))
    expect(screen.queryByTestId('site-scope-note')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: t.export }))
    await waitFor(() => expect(calls(fetchWithAuth).at(-1)).toContain(`/export.csv?${param}`))
    fireEvent.mouseDown(screen.getByRole('tab', { name: t.tabs.customers }), { button: 0 })
    await waitFor(() => expect(calls(fetchCursorListPage).at(-1)).toContain(`/customers?${param}`))
  })
})

describe('ReceivablesPage', () => {
  it('marks a credit that still has to be paid back (AUT-4689)', async () => {
    vi.mocked(fetchCursorListPage).mockResolvedValue(
      listPage([
        invoice('a', { outstanding: '0.00', customerCredit: '5000.00', payoutOpen: true }),
        invoice('b', { outstanding: '0.00', customerCredit: '82.00', payoutOpen: false }),
      ]) as never,
    )
    renderPage('/finance/receivables?credit=1')

    const credits = await screen.findAllByTestId('receivable-credit-amount')
    expect(credits[0]).toHaveTextContent('Auszahlung offen')
    expect(credits[1]).not.toHaveTextContent('Auszahlung offen')
  })

  it('AUT-4212 shows the invoice amount under a partly paid or credited open amount only', async () => {
    vi.mocked(fetchCursorListPage).mockResolvedValue(
      listPage([
        invoice('paid', { gross: '1200.00', paid: '500.00' }),
        invoice('credited', { gross: '900.00', credited: '200.00' }),
        invoice('unpaid', { gross: '700.00' }),
      ]) as never,
    )
    renderPage()

    const lines = await screen.findAllByTestId('receivable-of-gross')
    expect(lines.map((line) => line.textContent?.replace(/\s/g, ' '))).toEqual(['von € 1.200,00', 'von € 900,00'])
  })

  it('AUT-4212 turns on invoice date, invoice amount, paid and last payment from the columns menu', async () => {
    vi.mocked(fetchCursorListPage).mockResolvedValue(
      listPage([invoice('a', { gross: '1200.00', paid: '500.00', lastPaymentDate: '2026-11-25' })]) as never,
    )
    renderPage()
    await screen.findByText('RE-a')
    const names = [t.columns.invoiceDate, t.columns.gross, t.columns.paid, t.columns.lastPaymentDate]
    for (const name of names) expect(screen.queryByRole('columnheader', { name })).not.toBeInTheDocument()

    fireEvent.pointerDown(screen.getByRole('button', { name: deCommon.dataTable.columns }), { button: 0 })
    for (const name of names) fireEvent.click(await screen.findByRole('menuitemcheckbox', { name }))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

    for (const name of names) expect(await screen.findByRole('columnheader', { name })).toBeInTheDocument()
    expect(screen.getByText(formatDateShort('2026-11-02'))).toBeInTheDocument()
    expect(screen.getByText(formatDateShort('2026-11-25'))).toBeInTheDocument()
    expect(screen.getByText(/^€\s500,00$/)).toBeInTheDocument()
  })

  it.each([
    { column: 'invoiceNumber' as const, sortField: 'invoiceNumber' },
    { column: 'customer' as const, sortField: 'customer' },
  ])('AUT-4212 asks the server to sort by $sortField when its header is clicked', async ({ column, sortField }) => {
    renderPage()
    await screen.findByText('RE-a')
    fireEvent.click(screen.getByRole('button', { name: t.columns[column] }))
    await waitFor(() => expect(calls(fetchCursorListPage).at(-1)).toContain(`sortField=${sortField}&sortDirection=asc`))
  })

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

  it('offers no table toolbar search (the page has its own search box)', async () => {
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.queryByPlaceholderText(deCommon.dataTable.filterPlaceholder)).not.toBeInTheDocument()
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

  it('shows no bank link when the flag is off', async () => {
    session.role = 'ADMIN'
    session.bankReconciliationEnabled = false
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.queryByRole('link', { name: t.bankLink })).not.toBeInTheDocument()
  })

  it('shows the bank link to ACCOUNTING when the flag is on (AUT-1328)', async () => {
    session.role = 'ACCOUNTING'
    session.bankReconciliationEnabled = true
    renderPage()
    await screen.findByText('RE-a')
    expect(screen.getAllByRole('link', { name: t.bankLink }).length).toBeGreaterThan(0)
  })

  it('clears the list under a new tenant digest while its request is pending', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = renderPage('/finance/receivables', client)
    await screen.findByText('RE-a')
    expect(calls(fetchCursorListPage)).toHaveLength(1)
    vi.mocked(fetchCursorListPage).mockReturnValue(new Promise(() => undefined) as never)
    session.digest = 'tenant-b'
    view.rerender(pageTree('/finance/receivables', client))
    await waitFor(() => expect(screen.queryByText('RE-a')).not.toBeInTheDocument())
    await waitFor(() => expect(fetchCursorListPage).toHaveBeenCalledTimes(2))
    expect(vi.mocked(fetchCursorListPage).mock.calls[1][2]).toEqual({ expectedScopeDigest: 'tenant-b' })
    expect(client.getQueryCache().findAll({ queryKey: ['receivables', 'invoices'] }).map((q) => q.queryKey.at(-1))).toContain('tenant-b')
  })

  it('AUT-4210 offers the statement per row of the customer tab and says it holds all open invoices', async () => {
    vi.mocked(fetchCursorListPage).mockResolvedValue(
      listPage([
        { customerId: CUSTOMER_ID, customerName: 'Muster GmbH', openTotal: '700.00', overdueTotal: '700.00', oldestDueDate: null, invoiceCount: 1 },
      ]) as never,
    )
    renderPage('/finance/receivables?tab=customers')
    expect(await screen.findByRole('button', { name: t.statement.action })).toBeInTheDocument()
    expect(screen.queryByText(t.statement.allOpenNote)).not.toBeInTheDocument()
    cleanup()
    renderPage('/finance/receivables?tab=customers&overdueOnly=true')
    expect(await screen.findByText(t.statement.allOpenNote)).toBeInTheDocument()
  })

  it('AUT-2932 writes the typed search into the URL, list, summary and CSV', async () => {
    renderPage()
    await screen.findByText('RE-a')
    fireEvent.change(screen.getByRole('searchbox', { name: t.filters.search }), { target: { value: '1.889,28 ' } })
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('search=1.889%2C28'))
    expect(screen.getByRole('searchbox', { name: t.filters.search })).toHaveValue('1.889,28 ')
    await waitFor(() => expect(calls(fetchCursorListPage).at(-1)).toContain('search=1.889%2C28'))
    await waitFor(() => expect(calls(fetchWithAuth).at(-1)).toContain('/summary?search=1.889%2C28'))
    fireEvent.click(await screen.findByRole('button', { name: t.export }))
    await waitFor(() => expect(calls(fetchWithAuth).at(-1)).toContain('/export.csv?search=1.889%2C28'))
  })

  /** The table writes its sort into the URL 500 ms after opening, the search box 300 ms after the last key. */
  it.each([
    { moment: 'before the page shows the search', typedAt: 199, whenShown: 0 },
    { moment: 'right after the page shows the search', typedAt: 100, whenShown: 100 },
  ])('keeps the typed search when the table writes its URL $moment', async ({ typedAt, whenShown }) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      searchShown.run = () => vi.advanceTimersByTime(whenShown)
      renderPage()
      await act(async () => undefined)
      act(() => void vi.advanceTimersByTime(typedAt))
      fireEvent.change(screen.getByRole('searchbox', { name: t.filters.search }), { target: { value: 'Muster' } })
      act(() => void vi.advanceTimersByTime(whenShown ? 300 : 301))
      expect(screen.getByTestId('location')).toHaveTextContent('search=Muster')
      expect(screen.getByRole('searchbox', { name: t.filters.search })).toHaveValue('Muster')
      act(() => void vi.advanceTimersByTime(500))
      expect(screen.getByTestId('location')).toHaveTextContent('search=Muster&sortField=dueDate')
    } finally {
      searchShown.run = () => undefined
      vi.useRealTimers()
    }
  })

  it('AUT-2932 restores the search from the URL, keeps it across tabs and clears it with reset', async () => {
    renderPage('/finance/receivables?search=Muster')
    await screen.findByText('RE-a')
    const box = screen.getByRole('searchbox', { name: t.filters.search })
    expect(box).toHaveValue('Muster')
    expect(calls(fetchCursorListPage)[0]).toContain('search=Muster')
    fireEvent.mouseDown(screen.getByRole('tab', { name: t.tabs.customers }), { button: 0 })
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('tab=customers'))
    expect(screen.getByTestId('location')).toHaveTextContent('search=Muster')
    fireEvent.click(within(screen.getByRole('group', { name: t.filters.region })).getByRole('button', { name: t.filters.reset }))
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('search='))
    expect(screen.getByRole('searchbox', { name: t.filters.search })).toHaveValue('')
  })

  it('AUT-2932 reset drops text that has not reached the URL yet', async () => {
    renderPage('/finance/receivables?overdueOnly=true')
    await screen.findByText('RE-a')
    fireEvent.change(screen.getByRole('searchbox', { name: t.filters.search }), { target: { value: 'Muster' } })
    fireEvent.click(within(screen.getByRole('group', { name: t.filters.region })).getByRole('button', { name: t.filters.reset }))
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(screen.getByTestId('location')).not.toHaveTextContent('search=')
    expect(screen.getByRole('searchbox', { name: t.filters.search })).toHaveValue('')
  })
})

// AUT-4208: the payment is recorded at the customer, from the customer list or the list filtered to one.
describe('ReceivablesPage customer payment', () => {
  const action = deFinance.receivables.customerPayment.action

  it('offers it per customer row without opening the row', async () => {
    vi.mocked(fetchCursorListPage).mockResolvedValue(
      listPage([{ customerId: CUSTOMER_ID, customerName: 'Muster GmbH', openTotal: '700.00', overdueTotal: '0.00', invoiceCount: 1 }]) as never,
    )
    renderPage('/finance/receivables?tab=customers')

    fireEvent.click((await screen.findAllByRole('button', { name: action }))[0])

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Muster GmbH')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('tab=customers')
  })

  it('offers it above the invoices of one customer, and not for the unfiltered list', async () => {
    renderPage(`/finance/receivables?customerId=${CUSTOMER_ID}`)
    expect(await screen.findByRole('button', { name: action })).toBeInTheDocument()
    cleanup()

    renderPage()
    await screen.findByText('RE-a')
    expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument()
  })
})
