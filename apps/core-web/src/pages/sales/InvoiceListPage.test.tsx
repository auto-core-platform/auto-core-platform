import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@/api/types'
import * as salesApi from '@/api/sales'
import { fetchSearchGroups } from '@/api/search'
import { fetchWithAuth } from '@/api/client'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import { createEchoSafeInvalidator } from '@/features/realtime/echo-safe-invalidator'
import { getQueryKeysToInvalidateForEntityType } from '@/features/realtime/dashboard-entity-map'
import { resetCursorRecoveryForTests } from '@/api/cursor-recovery'
import deCommon from '../../../../../locales/de/common.json'
import deEnums from '../../../../../locales/de/enums.json'
import deErrors from '../../../../../locales/de/errors.json'
import { resetIntentPrefetchScheduler } from '@/lib/intent-prefetch'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import InvoiceListPage from './InvoiceListPage'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { deSales } from '@/test/de-sales'
import { changeUiLanguage } from '@/lib/i18n'
import { formatCurrency, formatDateShort } from '@/lib/format'
import { triggerBlobDownload } from '@/lib/download'
import { registerGermanUiForTests } from '@/test/german-ui'

vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))

registerGermanUiForTests()

const mockNavigate = vi.fn()
const mockUseAuth = vi.fn((): { claims: { role?: string } | null } => ({
  claims: { role: 'ADMIN' },
}))

vi.mock('@/api/search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/search')>()),
  fetchSearchGroups: vi.fn(),
}))
vi.mock('./InvoiceBacklogPanel', () => ({ InvoiceBacklogPanel: () => null }))
vi.mock('@/api/invoice-backlog', () => ({
  useBillableOrders: () => ({ data: undefined, isError: false }),
  useUnbilledDeliveries: () => ({ data: undefined, isError: false }),
}))
vi.mock('@/api/sales', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/sales')>()
  return {
    ...actual,
    useInvoices: vi.fn(),
  }
})
let mockSites: { id: string; name: string }[] = []
vi.mock('@/api/sites', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/sites')>()),
  useMySites: () => ({ data: mockSites }),
  useSiteDirectory: () => ({ data: mockSites }),
}))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => mockUseAuth(),
}))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const customer = {
  id: 'cust-1',
  type: 'PRIVATE' as const,
  first_name: 'Ada',
  last_name: 'Lovelace',
}

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'inv-1',
    status: 'FINALIZED',
    customer_id: customer.id,
    customer,
    date: '2026-01-15T00:00:00.000Z',
    due_date: '2026-01-29T00:00:00.000Z',
    total_net: '100.00',
    total_tax: '19.00',
    total_gross: '119.00',
    items: [],
    invoice_number: 'RE-2026-0001',
    draft_number: 'RE-D-1041',
    ...overrides,
  }
}


const rowOf = (number: string) => screen.getByText(number).closest('[data-table-row]') as HTMLElement

const jsonResponse = (body: unknown): Response => ({ ok: true, json: async () => body }) as Response
const BLOCK = 50

/** The invoice API of one test: cursor blocks (`offset:<n>` cursor) of `rows`, and the capped count. */
function serveInvoices(getRows: () => Invoice[]) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const parsed = new URL(String(url), 'http://acp.test')
    const rows = getRows()
    if (parsed.pathname.endsWith('/capped-count')) return jsonResponse({ count: rows.length, isCapped: false })
    if (parsed.searchParams.get('pagination') !== 'cursor') return jsonResponse(rows)
    const start = Number((parsed.searchParams.get('cursor') ?? 'offset:0').split(':')[1])
    const end = start + BLOCK
    return jsonResponse({
      data: rows.slice(start, end),
      meta: { nextCursor: end < rows.length ? `offset:${end}` : null, hasNextPage: end < rows.length, limit: BLOCK },
    })
  })
}

const manyInvoices = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    makeInvoice({ id: `inv-${index}`, invoice_number: `RE-2026-${String(index + 1).padStart(4, '0')}` }),
  )

// Dates and numbers are crossed so each sort direction is a different visible order.
const crossedDateInvoices = [
  makeInvoice({ id: 'inv-mar', invoice_number: 'RE-2026-0001', date: '2026-03-01T00:00:00.000Z' }),
  makeInvoice({ id: 'inv-jan', invoice_number: 'RE-2026-0002', date: '2026-01-01T00:00:00.000Z' }),
  makeInvoice({ id: 'inv-feb', invoice_number: 'RE-2026-0003', date: '2026-02-01T00:00:00.000Z' }),
]
const DATE_DESC_NUMBERS = ['RE-2026-0001', 'RE-2026-0003', 'RE-2026-0002']
const DATE_ASC_NUMBERS = ['RE-2026-0002', 'RE-2026-0003', 'RE-2026-0001']
const NUMBER_ASC_NUMBERS = ['RE-2026-0001', 'RE-2026-0002', 'RE-2026-0003']

/** Cursor responses follow the requested sort. A missing sort is the API default: date descending. */
function serveInvoicesInRequestedOrder(rows: Invoice[]) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const parsed = new URL(String(url), 'http://acp.test')
    const field = parsed.searchParams.get('sortField')
    const direction = parsed.searchParams.get('sortDirection')
    const byNumber = field === 'invoice_number'
    const sign = direction === 'asc' ? 1 : -1
    const ordered = [...rows].sort((left, right) => {
      const leftValue = byNumber ? (left.invoice_number ?? '') : left.date
      const rightValue = byNumber ? (right.invoice_number ?? '') : right.date
      return leftValue.localeCompare(rightValue) * sign
    })
    if (parsed.pathname.endsWith('/capped-count')) return jsonResponse({ count: rows.length, isCapped: false })
    if (parsed.searchParams.get('pagination') !== 'cursor') return jsonResponse(ordered)
    return jsonResponse({
      data: ordered,
      meta: { nextCursor: null, hasNextPage: false, limit: BLOCK },
    })
  })
}

const dateHeader = () => screen.getByRole('columnheader', { name: /Datum/ })
const clickColumn = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

/** Every list request (not the count, not a detail) the page sent, as parsed URLs. */
const listRequests = () =>
  vi
    .mocked(fetchWithAuth)
    .mock.calls.map((call) => new URL(String(call[0]), 'http://acp.test'))
    .filter((url) => url.pathname === '/api/sales/invoices')
const cursorRequests = () => listRequests().filter((url) => url.searchParams.get('pagination') === 'cursor')
const loadedNumbers = () =>
  Array.from(document.querySelectorAll('[data-table-row="true"]')).map((row) => /RE-2026-\d{4}/.exec(row.textContent ?? '')?.[0])

function renderPage(initialPath = '/sales/invoices', queryClient?: QueryClient) {
  const client =
    queryClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        <MemoryRouter initialEntries={[initialPath]}>
          <InvoiceListPage />
        </MemoryRouter>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

const dt = deCommon.dataTable

describe('InvoiceListPage', () => {
  // jsdom has no layout; the default route is an infinite (virtualized) list.
  let restoreLayout: () => void

  beforeEach(() => {
    resetCursorRecoveryForTests()
    restoreLayout = mockListLayout()
    mockNavigate.mockReset()
    mockSites = []
    mockUseAuth.mockReturnValue({ claims: { role: 'ADMIN' } })
    resetIntentPrefetchScheduler()
    asMock(salesApi.useInvoices).mockReturnValue({ data: [], isLoading: false })
    serveInvoices(() => [makeInvoice()])
  })

  afterEach(() => {
    cleanup()
    restoreLayout()
    resetIntentPrefetchScheduler()
    vi.useRealTimers()
    Reflect.deleteProperty(navigator, 'connection')
    vi.clearAllMocks()
  })

  afterAll(settleVirtualizerTimers)

  it('renders the invoice list DataTable (AUT-311)', async () => {
    renderPage()

    expect(screen.getByRole('heading', { name: deSales.invoices.list.title })).toBeInTheDocument()
    expect(await screen.findByText('RE-2026-0001')).toBeInTheDocument()
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
  })

  it.each([
    { name: 'one site', sites: ['Wien'], shown: false },
    { name: 'several sites', sites: ['Wien', 'Graz'], shown: true },
  ])('AUT-2848: WHEN the tenant has $name THEN the Standort column is shown: $shown', async ({ sites, shown }) => {
    mockSites = sites.map((name) => ({ id: name, name }))
    serveInvoices(() => [makeInvoice({ site_id: 'Graz', site: { name: 'Graz' } })])
    renderPage()

    await screen.findByText('RE-2026-0001')
    const header = screen.queryByRole('columnheader', { name: new RegExp(deSales.invoices.list.columns.site) })
    expect(header !== null).toBe(shown)
    expect(within(rowOf('RE-2026-0001')).queryByText('Graz') !== null).toBe(shown)
  })

  it('AUT-1592: WHEN an invoice with a balance is exported THEN no CSV column holds phone-only or screen-reader text', async () => {
    serveInvoices(() => [makeInvoice({ total_gross: '19900.00', paid_amount: '0.00', outstanding_amount: '19900.00' })])
    renderPage()
    await screen.findByText('RE-2026-0001')

    fireEvent.click(screen.getByRole('button', { name: dt.exportCsv }))

    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledTimes(1))
    const blob = vi.mocked(triggerBlobDownload).mock.calls[0]?.[0] as Blob
    const [header, row] = (await blob.text()).trim().split(/\r?\n/)
    const plain = (text: string) => text.replace(/\s+/g, ' ')
    const cells = plain(row).split(';')
    expect(cells.at(-1)).toBe(plain(formatCurrency(19900)))
    expect(cells).toHaveLength(plain(header).split(';').length)
    expect(plain(row)).not.toMatch(/Bezahlt:|Offen:/)
  })

  // AUT-946 scenario 1: capped count appears before page one — skeleton must not outlive the count.
  it('AUT-946: WHEN the count is visible but page one is still pending THEN the table body does not keep skeleton rows', async () => {
    let releaseList: () => void = () => undefined
    const listBlocked = new Promise<void>((resolve) => {
      releaseList = resolve
    })
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const parsed = new URL(String(url), 'http://acp.test')
      if (parsed.pathname.endsWith('/capped-count')) return jsonResponse({ count: 1, isCapped: false })
      if (parsed.searchParams.get('pagination') === 'cursor') {
        await listBlocked
        return jsonResponse({
          data: [makeInvoice()],
          meta: { nextCursor: null, hasNextPage: false, limit: BLOCK },
        })
      }
      return jsonResponse([])
    })
    renderPage()
    await waitFor(() => expect(screen.getByTestId('data-table-count')).toHaveTextContent('1 Treffer'))
    vi.useFakeTimers()
    try {
      act(() => vi.advanceTimersByTime(550))
    } finally {
      vi.useRealTimers()
    }
    expect(document.querySelector('tbody .animate-pulse')).toBeNull()
    releaseList()
    await screen.findByText('RE-2026-0001')
  })

  it.each(['de', 'en'] as const)('shows the product draft number without a UUID in the %s invoice list', async (language) => {
    await changeUiLanguage(language)
    const invoiceId = '600ad785-64af-43ce-9fbd-9ce37b2c0c41'
    serveInvoices(() => [makeInvoice({
      id: invoiceId,
      status: 'DRAFT',
      invoice_number: undefined,
      draft_number: 'RE-D-1042',
    })])

    renderPage()

    expect(await screen.findByText('RE-D-1042')).toBeInTheDocument()
    expect(screen.getByRole('table')).not.toHaveTextContent(invoiceId)
    expect(screen.getByRole('table')).not.toHaveTextContent('600ad785')
  })

  it('opens sales-order drafts on the edit route and finalized invoices on detail', async () => {
    serveInvoices(() => [
      makeInvoice({ id: 'inv-draft-so', status: 'DRAFT', sales_order_id: 'so-1', invoice_number: undefined, draft_number: 'RE-D-1042' }),
      makeInvoice({ id: 'inv-final', status: 'FINALIZED', invoice_number: 'RE-2026-0099' }),
    ])

    renderPage()

    fireEvent.click(await screen.findByText('RE-D-1042'))
    expect(mockNavigate).toHaveBeenCalledWith(APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', 'inv-draft-so'))

    fireEvent.click(screen.getByText('RE-2026-0099'))
    expect(mockNavigate).toHaveBeenCalledWith(APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', 'inv-final'))
  })

  // Regression: the page used to load every invoice and sort in the browser; each mode must ask only its own source.
  it.each([
    ['the default (newest first)', 'cursor', '', { sortField: 'date', sortDirection: 'desc' }],
    ['the number sort', 'cursor', '?sortField=invoice_number&sortDirection=asc', { sortField: 'invoice_number', sortDirection: 'asc' }],
    ['the number alias sort', 'cursor', '?sortField=number&sortDirection=desc', { sortField: 'invoice_number', sortDirection: 'desc' }],
    ['an unknown sortField (never silent classic fallback)', 'cursor', '?sortField=bogus&sortDirection=asc', { sortField: 'bogus', sortDirection: 'asc' }],
    ['the date sort', 'cursor', '?sortField=date&sortDirection=asc', { sortField: 'date', sortDirection: 'asc' }],
    ['the customer sort', 'unpaged', '?sortField=customer&sortDirection=asc', undefined],
    ['the status sort', 'unpaged', '?sortField=status&sortDirection=desc', undefined],
    ['the total sort', 'unpaged', '?sortField=total_gross&sortDirection=asc', undefined],
  ] as const)('WHEN the list opens with %s THEN it uses the %s list source', async (_label, mode, search, expectedSort) => {
    renderPage(`/sales/invoices${search}`)

    if (mode === 'cursor') {
      await waitFor(() => expect(cursorRequests()).not.toHaveLength(0))
      const first = Object.fromEntries(cursorRequests()[0].searchParams)
      expect(first).toMatchObject({ pagination: 'cursor', limit: '50', ...expectedSort })
      expect(first).not.toHaveProperty('page')
      expect(asMock(salesApi.useInvoices)).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }))
    } else {
      await waitFor(() => expect(asMock(salesApi.useInvoices)).toHaveBeenCalledWith(expect.objectContaining({ enabled: true })))
      expect(listRequests()).toHaveLength(0)
    }
  })

  it('WHEN sortField=bogus receives 400 LIST_CURSOR_SORT_UNSUPPORTED THEN useInvoices stays disabled and the error is shown', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const parsed = new URL(String(url), 'http://acp.test')
      if (parsed.pathname.endsWith('/capped-count')) return jsonResponse({ count: 1, isCapped: false })
      return {
        ok: false,
        status: 400,
        json: async () => ({
          statusCode: 400,
          code: 'LIST_CURSOR_SORT_UNSUPPORTED',
          message: 'LIST_CURSOR_SORT_UNSUPPORTED',
        }),
      } as Response
    })

    renderPage('/sales/invoices?sortField=bogus&sortDirection=asc')

    expect(await screen.findByText(deErrors.codes.LIST_CURSOR_SORT_UNSUPPORTED)).toBeInTheDocument()
    expect(asMock(salesApi.useInvoices)).not.toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))
    expect(asMock(salesApi.useInvoices)).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }))
  })

  // Scenario 1: blocks continue from the cursor the server returned, with the same sort, so the order cannot reshuffle.
  it('WHEN invoices are sorted by number and the next block loads THEN it continues from the returned cursor without repeats', async () => {
    serveInvoices(() => manyInvoices(120))
    renderPage('/sales/invoices?sortField=invoice_number&sortDirection=asc')

    await screen.findByText('RE-2026-0001')
    fireEvent.click(await screen.findByRole('button', { name: dt.infinite.loadMore }))

    await waitFor(() => expect(cursorRequests()).toHaveLength(2))
    const [first, next] = cursorRequests().map((url) => Object.fromEntries(url.searchParams))
    expect(first).not.toHaveProperty('cursor')
    expect(next).toEqual({ ...first, cursor: 'offset:50' })
    await waitFor(() => expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'false'))
    expect(new Set(loadedNumbers()).size).toBe(loadedNumbers().length)
  })

  // Scenario 2: the realtime event of an issued invoice marks the list outdated instead of re-requesting or reshuffling it.
  it('WHEN a new invoice is issued while the list is open THEN "Liste aktualisieren" appears and the visible rows stay put', async () => {
    let rows = [makeInvoice({ id: 'inv-old', invoice_number: 'RE-2026-0001' })]
    serveInvoices(() => rows)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    renderPage('/sales/invoices', client)
    await screen.findByText('RE-2026-0001')
    const requestsBefore = vi.mocked(fetchWithAuth).mock.calls.length

    rows = [makeInvoice({ id: 'inv-new', invoice_number: 'RE-2026-0002' }), ...rows]
    // The invalidation every realtime INVOICE event takes.
    act(() => {
      for (const queryKey of getQueryKeysToInvalidateForEntityType('INVOICE')) createEchoSafeInvalidator(client).invalidate(queryKey)
    })

    const refresh = await screen.findByRole('button', { name: dt.refreshList })
    expect(vi.mocked(fetchWithAuth).mock.calls).toHaveLength(requestsBefore)
    expect(loadedNumbers()).toEqual(['RE-2026-0001'])

    fireEvent.click(refresh)
    await waitFor(() => expect(loadedNumbers()).toEqual(['RE-2026-0002', 'RE-2026-0001']))
    expect(cursorRequests().at(-1)?.searchParams.has('cursor')).toBe(false)
  })

  it('WHEN the unpaged list is searched THEN useInvoices gets the term and the matches are listed (AUT-3331)', async () => {
    asMock(salesApi.useInvoices).mockImplementation((options?: { search?: string }) => ({
      data: options?.search
        ? [makeInvoice({ id: 'inv-alan', invoice_number: 'RE-2026-0002' })]
        : [makeInvoice(), makeInvoice({ id: 'inv-alan', invoice_number: 'RE-2026-0002' })],
      isLoading: false,
    }))

    renderPage('/sales/invoices?sortField=customer&sortDirection=asc')
    fireEvent.change(screen.getByPlaceholderText(deSales.invoices.list.searchPlaceholder), { target: { value: 'kindersitz' } })

    await waitFor(() => expect(screen.queryByText('RE-2026-0001')).not.toBeInTheDocument())
    expect(screen.getByText('RE-2026-0002')).toBeInTheDocument()
    expect(salesApi.useInvoices).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'kindersitz' }))
  })

  it('WHEN "Mosser" finds nothing THEN "Meinten Sie" offers Moser and a click searches the list for it (AUT-3331)', async () => {
    vi.mocked(fetchSearchGroups).mockImplementation(async function* () {
      yield { type: 'customer', results: [{ type: 'customer', id: 'c-moser', title: 'Gerhard Moser', subtitle: null, href: '/customers/c-moser', score: 0.3, fuzzy: true }] }
    })
    serveInvoices(() => [])

    renderPage('/sales/invoices?search=Mosser')

    const suggestions = await screen.findByTestId('list-suggestions')
    expect(suggestions).toHaveTextContent(dt.didYouMean)
    expect(vi.mocked(fetchSearchGroups).mock.calls[0].slice(0, 2)).toEqual(['Mosser', ['customer']])
    fireEvent.click(within(suggestions).getByRole('button', { name: 'Gerhard Moser' }))

    await waitFor(() => expect(cursorRequests().at(-1)?.searchParams.get('search')).toBe('Gerhard Moser'))
  })

  it('WHEN a search finds nothing and there is no similar customer THEN only the empty state shows (AUT-3331)', async () => {
    vi.mocked(fetchSearchGroups).mockImplementation(async function* () {})
    serveInvoices(() => [])

    renderPage('/sales/invoices?search=%25')

    expect(await screen.findByText(dt.noMatches.replace('{{term}}', '%'))).toBeInTheDocument()
    expect(screen.queryByTestId('list-suggestions')).not.toBeInTheDocument()
  })

  it('WHEN filter_status=DRAFT,ISSUED is in the URL THEN the cursor API gets the status and the chips show both', async () => {
    renderPage('/sales/invoices?filter_status=DRAFT,ISSUED')

    await screen.findByText('RE-2026-0001')
    expect(screen.getByTestId('invoice-quick-filter-draft')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('status-filter-chip-ISSUED')).toBeInTheDocument()
    const requests = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => new URL(String(url), 'http://acp.test'))
    expect(requests.some((url) => !url.pathname.endsWith('/capped-count') && url.searchParams.get('status') === 'DRAFT,ISSUED')).toBe(true)
    expect(requests.some((url) => url.pathname.endsWith('/capped-count') && url.searchParams.get('status') === 'DRAFT,ISSUED')).toBe(true)
  })

  it('WHEN the Entwürfe quick filter is toggled off THEN the status leaves the request', async () => {
    renderPage('/sales/invoices?filter_status=DRAFT')
    fireEvent.click(await screen.findByTestId('invoice-quick-filter-draft'))

    await waitFor(() => expect(screen.getByTestId('invoice-quick-filter-draft')).toHaveAttribute('aria-pressed', 'false'))
    await waitFor(() => {
      const last = new URL(String(vi.mocked(fetchWithAuth).mock.calls.at(-1)?.[0]), 'http://acp.test')
      expect(last.searchParams.has('status')).toBe(false)
    })
  })

  it('WHEN the "not sent" quick filter is pressed THEN the cursor API gets status=UNSENT', async () => {
    renderPage('/sales/invoices')
    fireEvent.click(await screen.findByTestId('invoice-quick-filter-unsent'))

    expect(screen.getByTestId('invoice-quick-filter-unsent')).toHaveTextContent(deSales.invoices.list.quickFilters.unsent)
    await waitFor(() => {
      const statuses = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => new URL(String(url), 'http://acp.test').searchParams.get('status'))
      expect(statuses).toContain('UNSENT')
    })
  })

  it('WHEN filter_status is unknown THEN no chip and no status request, but a visible hint', async () => {
    renderPage('/sales/invoices?filter_status=BOGUS')

    await screen.findByText('RE-2026-0001')
    expect(screen.queryByTestId('status-filter-chip-BOGUS')).not.toBeInTheDocument()
    expect(screen.getByTestId('invoice-unknown-status-filter')).toHaveTextContent('BOGUS')
    const statuses = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => new URL(String(url), 'http://acp.test').searchParams.get('status'))
    expect(statuses.every((status) => status === null)).toBe(true)
  })

  it.each([
    ['OVERDUE', ['RE-2026-0001'], ['RE-2026-0002', 'RE-2026-0003', 'RE-2026-0005']],
    ['OPEN', ['RE-2026-0001', 'RE-2026-0002'], ['RE-2026-0003', 'RE-2026-0005', 'RE-D-1042']],
    ['DRAFT', ['RE-D-1042'], ['RE-2026-0001', 'RE-2026-0002', 'RE-2026-0003']],
  ])('WHEN the unpaged list has filter_status=%s THEN only matching invoices remain', (status, shown, hidden) => {
    asMock(salesApi.useInvoices).mockReturnValue({
      data: [
        makeInvoice({ id: 'inv-late', invoice_number: 'RE-2026-0001', status: 'ISSUED', due_date: '2020-01-01T00:00:00.000Z', outstanding_amount: '119.00' }),
        makeInvoice({ id: 'inv-future', invoice_number: 'RE-2026-0002', status: 'ISSUED', due_date: '2999-01-01T00:00:00.000Z', outstanding_amount: '119.00' }),
        // Fully credited: the status stays ISSUED, but nothing is left to pay.
        makeInvoice({ id: 'inv-credited', invoice_number: 'RE-2026-0005', status: 'ISSUED', due_date: '2020-01-01T00:00:00.000Z', outstanding_amount: '0.00' }),
        makeInvoice({ id: 'inv-paid', invoice_number: 'RE-2026-0003', status: 'PAID', due_date: '2020-01-01T00:00:00.000Z' }),
        makeInvoice({ id: 'inv-draft', invoice_number: undefined, draft_number: 'RE-D-1042', status: 'DRAFT', due_date: '2999-01-01T00:00:00.000Z' }),
      ],
      isLoading: false,
    })

    renderPage(`/sales/invoices?sortField=customer&sortDirection=asc&filter_status=${status}`)

    for (const number of shown) expect(screen.getByText(number)).toBeInTheDocument()
    for (const number of hidden) expect(screen.queryByText(number)).not.toBeInTheDocument()
  })

  it('AUT-1587: WHEN the list shows an open overdue invoice THEN it has a Fällig-am column and the overdue badge with days; WHEN sorted by due date THEN it stays on the unpaged list', () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
    asMock(salesApi.useInvoices).mockReturnValue({
      data: [
        makeInvoice({ id: 'inv-late', invoice_number: 'RE-2026-0007', due_date: daysAgo(14), outstanding_amount: '1068.00', paid_amount: '0.00' }),
        makeInvoice({ id: 'inv-paid', invoice_number: 'RE-2026-0008', status: 'PAID', due_date: daysAgo(14), outstanding_amount: '0.00', paid_amount: '119.00' }),
      ],
      isLoading: false,
    })

    renderPage('/sales/invoices?sortField=due_date&sortDirection=asc')

    expect(screen.getByRole('columnheader', { name: new RegExp(deSales.invoices.list.columns.dueDate) })).toBeVisible()
    expect(screen.getAllByText('Überfällig · 14 Tage')).toHaveLength(1)
    expect(vi.mocked(fetchWithAuth)).not.toHaveBeenCalled()
  })

  it('AUT-1587: WHEN filter_status=FINALIZED contains an overdue open invoice THEN its row still shows the overdue badge and the status column stays', async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
    serveInvoices(() => [
      makeInvoice({ id: 'inv-late', invoice_number: 'RE-2026-0007', status: 'FINALIZED', due_date: daysAgo(14), outstanding_amount: '1068.00', paid_amount: '0.00' }),
      makeInvoice({ id: 'inv-ok', invoice_number: 'RE-2026-0010', status: 'FINALIZED', due_date: daysAgo(-10), outstanding_amount: '119.00', paid_amount: '0.00' }),
    ])
    renderPage('/sales/invoices?filter_status=FINALIZED')

    await screen.findByText('RE-2026-0007')
    expect(screen.getByRole('columnheader', { name: deSales.invoices.list.columns.status })).toBeInTheDocument()
    expect(within(rowOf('RE-2026-0007')).getByText('Überfällig · 14 Tage')).toBeVisible()
    expect(within(rowOf('RE-2026-0010')).queryByText(/Überfällig/)).not.toBeInTheDocument()
  })

  it('AUT-1587: WHEN the list is exported THEN the CSV has the Fällig-am column with the due date and the overdue badge text', async () => {
    const dueDate = new Date(Date.now() - 14 * 86_400_000).toISOString()
    serveInvoices(() => [
      makeInvoice({ id: 'inv-late', invoice_number: 'RE-2026-0007', status: 'FINALIZED', due_date: dueDate, outstanding_amount: '1068.00', paid_amount: '0.00' }),
    ])
    renderPage('/sales/invoices')

    await screen.findByText('RE-2026-0007')
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.exportCsv }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
    const csv = await vi.mocked(triggerBlobDownload).mock.calls.at(-1)![0].text()
    const [header, line] = csv.split(/\r?\n/)

    expect(header).toContain(deSales.invoices.list.columns.dueDate)
    expect(line).toContain(formatDateShort(dueDate))
    expect(line).toContain('Überfällig · 14 Tage')
  })

  it('sorts the unpaged list by customer name', () => {
    asMock(salesApi.useInvoices).mockReturnValue({
      data: [
        makeInvoice({ id: 'inv-b', invoice_number: 'RE-2026-0002', customer: { ...customer, last_name: 'Turing' } }),
        makeInvoice({ id: 'inv-a', invoice_number: 'RE-2026-0001', customer: { ...customer, last_name: 'Lovelace' } }),
      ],
      isLoading: false,
    })

    renderPage('/sales/invoices?sortField=customer&sortDirection=asc')

    expect(loadedNumbers()).toEqual(['RE-2026-0001', 'RE-2026-0002'])
  })

  it.each([
    {
      caseName: 'saveData is set',
      saveData: true,
      role: 'ADMIN',
    },
    {
      caseName: 'role cannot open invoice details (TECH)',
      saveData: false,
      role: 'TECH',
    },
  ])(
    'WHEN saveData is set or the role cannot open invoice details THEN no prefetch is sent ($caseName)',
    async ({ saveData, role }) => {
      Object.defineProperty(navigator, 'connection', {
        value: { saveData },
        configurable: true,
      })
      mockUseAuth.mockReturnValue({ claims: { role } })

      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      const prefetchSpy = vi.spyOn(queryClient, 'prefetchQuery').mockResolvedValue(undefined)

      const { container } = renderPage('/sales/invoices', queryClient)
      await screen.findByText('RE-2026-0001')
      const row = container.querySelector('tr[data-table-row="true"]')
      expect(row).not.toBeNull()

      vi.useFakeTimers()
      fireEvent.pointerEnter(row!, { pointerType: 'mouse' })
      vi.advanceTimersByTime(100)

      expect(prefetchSpy).toHaveBeenCalledTimes(0)
    },
  )

  it.each([
    {
      name: 'partially paid 50 of 120',
      invoice: makeInvoice({
        id: 'inv-partial',
        invoice_number: 'RE-2026-0003',
        status: 'ISSUED',
        total_gross: '120.00',
        paid_amount: '50.00',
        outstanding_amount: '70.00',
      }),
      expectedTexts: [deSales.invoices.paymentState.open, 'Teilweise bezahlt', formatCurrency(50), formatCurrency(70), formatCurrency(120)],
      absentTexts: [] as string[],
    },
    {
      name: 'unpaid issued invoice',
      invoice: makeInvoice({
        id: 'inv-unpaid',
        invoice_number: 'RE-2026-0004',
        status: 'ISSUED',
        total_gross: '120.00',
        paid_amount: '0.00',
        outstanding_amount: '120.00',
      }),
      expectedTexts: [deSales.invoices.paymentState.open, formatCurrency(0), formatCurrency(120)],
      absentTexts: ['Teilweise bezahlt'],
    },
    {
      name: 'fully paid invoice',
      invoice: makeInvoice({
        id: 'inv-paid',
        invoice_number: 'RE-2026-0005',
        status: 'PAID',
        total_gross: '120.00',
        paid_amount: '120.00',
        outstanding_amount: '0.00',
      }),
      expectedTexts: ['Bezahlt', formatCurrency(120), formatCurrency(0)],
      absentTexts: ['Teilweise bezahlt'],
    },
    {
      name: 'draft invoice has no false outstanding',
      invoice: makeInvoice({
        id: 'inv-draft',
        invoice_number: null,
        draft_number: 'RE-D-1042',
        status: 'DRAFT',
        total_gross: '120.00',
      }),
      expectedTexts: ['Entwurf', 'RE-D-1042', formatCurrency(120)],
      absentTexts: ['Teilweise bezahlt', formatCurrency(0)],
    },
  ])(
    'shows paid, outstanding, and partial payment state for $name',
    async ({ invoice, expectedTexts, absentTexts }) => {
      serveInvoices(() => [invoice])
      renderPage('/sales/invoices')

      const row = (await screen.findByText(invoice.invoice_number ?? invoice.draft_number!)).closest('tr')
      expect(row).not.toBeNull()
      for (const text of expectedTexts) {
        expect(row!.textContent).toContain(text)
      }
      for (const text of absentTexts) {
        expect(row!.textContent).not.toContain(text)
      }
    },
  )

  it('AUT-1587: WHEN a saved view or link carries cols=paid_amount THEN Bezahlt stays hidden, and without it Bezahlt stays shown', async () => {
    renderPage('/sales/invoices?cols=paid_amount')
    await screen.findByText('RE-2026-0001')
    expect(screen.queryByRole('columnheader', { name: deSales.invoices.list.columns.paid })).not.toBeInTheDocument()
    cleanup()

    renderPage('/sales/invoices')
    await screen.findByText('RE-2026-0001')
    expect(screen.getByRole('columnheader', { name: deSales.invoices.list.columns.paid })).toBeInTheDocument()
  })

  it('does not allow sorting by paid_amount or outstanding_amount on the cursor endpoint', async () => {
    renderPage('/sales/invoices')
    await screen.findByText('RE-2026-0001')

    const paidHeader = screen.getByRole('columnheader', { name: deSales.invoices.list.columns.paid })
    const outstandingHeader = screen.getByRole('columnheader', { name: deSales.invoices.list.columns.outstanding })

    expect(paidHeader.querySelector('button')).toBeNull()
    expect(outstandingHeader.querySelector('button')).toBeNull()

    fireEvent.click(paidHeader)
    fireEvent.click(outstandingHeader)

    const sentSortFields = cursorRequests().map((url) => url.searchParams.get('sortField'))
    expect(sentSortFields).not.toContain('paid_amount')
    expect(sentSortFields).not.toContain('outstanding_amount')
  })

  // AUT-1095: clearing the default date-desc sort used to fall straight back to date desc, so the click looked like a no-op.
  it('AUT-1095: WHEN the invoice list is in its default Datum desc order and the user clicks Datum THEN the list sorts by date ascending and the header shows the asc indicator', async () => {
    serveInvoicesInRequestedOrder(crossedDateInvoices)
    renderPage()

    await screen.findByText('RE-2026-0001')
    expect(loadedNumbers()).toEqual(DATE_DESC_NUMBERS)
    expect(dateHeader()).toHaveAttribute('aria-sort', 'descending')

    clickColumn(deSales.invoices.list.columns.date)

    await waitFor(() => expect(loadedNumbers()).toEqual(DATE_ASC_NUMBERS))
    expect(dateHeader()).toHaveAttribute('aria-sort', 'ascending')
    expect(Object.fromEntries(cursorRequests().at(-1)!.searchParams)).toMatchObject({
      sortField: 'date',
      sortDirection: 'asc',
    })
  })

  it('AUT-1095: WHEN the user clicks Datum again THEN it returns to date descending', async () => {
    serveInvoicesInRequestedOrder(crossedDateInvoices)
    renderPage()

    await screen.findByText('RE-2026-0001')
    clickColumn(deSales.invoices.list.columns.date)
    await waitFor(() => expect(loadedNumbers()).toEqual(DATE_ASC_NUMBERS))

    clickColumn(deSales.invoices.list.columns.date)

    await waitFor(() => expect(loadedNumbers()).toEqual(DATE_DESC_NUMBERS))
    expect(dateHeader()).toHaveAttribute('aria-sort', 'descending')
    expect(Object.fromEntries(cursorRequests().at(-1)!.searchParams)).toMatchObject({
      sortField: 'date',
      sortDirection: 'desc',
    })
  })

  it('AUT-1095: WHEN the user sorts by number and then clicks Datum THEN the list sorts by date ascending', async () => {
    serveInvoicesInRequestedOrder(crossedDateInvoices)
    renderPage()

    await screen.findByText('RE-2026-0001')
    clickColumn(deSales.invoices.list.columns.invoiceNumber)
    await waitFor(() => expect(loadedNumbers()).toEqual(NUMBER_ASC_NUMBERS))

    clickColumn(deSales.invoices.list.columns.date)

    await waitFor(() => expect(loadedNumbers()).toEqual(DATE_ASC_NUMBERS))
    expect(dateHeader()).toHaveAttribute('aria-sort', 'ascending')
    expect(Object.fromEntries(cursorRequests().at(-1)!.searchParams)).toMatchObject({
      sortField: 'date',
      sortDirection: 'asc',
    })
  })

  // Regression guard (AUT-1112): filtered invoice list shows status once in toolbar and omits repeated row badge; multi-status & unfiltered keep row badges.
  it('shows the active status in the toolbar and omits the repeated row badge when filtered to ISSUED, while multi-status and unfiltered keep row badges', async () => {
    serveInvoices(() => [
      makeInvoice({ id: 'inv-1', invoice_number: 'RE-2026-0001', status: 'ISSUED' }),
      makeInvoice({ id: 'inv-2', invoice_number: 'RE-2026-0002', status: 'ISSUED' }),
    ])
    renderPage('/sales/invoices?filter_status=ISSUED')

    await screen.findByText('RE-2026-0001')
    expect(screen.getByTestId('status-filter-chip-ISSUED')).toHaveTextContent(deSales.invoices.paymentState.open)
    const rows = document.querySelectorAll('[data-table-row]')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.textContent).not.toContain(deSales.invoices.paymentState.open)
    }
    expect(screen.queryByRole('columnheader', { name: deSales.invoices.list.columns.status })).not.toBeInTheDocument()

    cleanup()
    serveInvoices(() => [
      makeInvoice({ id: 'inv-1', invoice_number: 'RE-2026-0001', status: 'ISSUED' }),
      makeInvoice({ id: 'inv-2', invoice_number: 'RE-2026-0002', status: 'DRAFT' }),
    ])
    renderPage('/sales/invoices?filter_status=ISSUED,DRAFT')

    await screen.findByText('RE-2026-0001')
    expect(screen.getByRole('columnheader', { name: deSales.invoices.list.columns.status })).toBeInTheDocument()
    expect(within(rowOf('RE-2026-0001')).getAllByText(deSales.invoices.paymentState.open)).toHaveLength(1)
    expect(screen.getAllByText(deEnums.status.DRAFT)).toHaveLength(1)

    cleanup()
    renderPage('/sales/invoices')

    await screen.findByText('RE-2026-0001')
    expect(within(rowOf('RE-2026-0001')).getAllByText(deSales.invoices.paymentState.open)).toHaveLength(1)
    expect(screen.getByText(deEnums.status.DRAFT)).toBeInTheDocument()
  })

  // AUT-1588: a credited row differs from the "Offen" chip, so it keeps its badge and the column stays.
  it('keeps the Gutgeschrieben badge and the status column for a credited row under filter_status=FINALIZED', async () => {
    serveInvoices(() => [
      makeInvoice({ id: 'inv-1', invoice_number: 'RE-2026-0001', status: 'FINALIZED', paid_amount: '0.00', outstanding_amount: '119.00' }),
      makeInvoice({ id: 'inv-9', invoice_number: 'RE-2026-0009', status: 'FINALIZED', paid_amount: '0.00', outstanding_amount: '0.00', credited_amount: '119.00' }),
    ])
    renderPage('/sales/invoices?filter_status=FINALIZED')

    await screen.findByText('RE-2026-0009')
    expect(screen.getByTestId('status-filter-chip-FINALIZED')).toHaveTextContent(deSales.invoices.paymentState.open)
    expect(screen.getByRole('columnheader', { name: deSales.invoices.list.columns.status })).toBeInTheDocument()
    expect(within(rowOf('RE-2026-0009')).getByText(deSales.invoices.paymentState.credited)).toBeInTheDocument()
    expect(within(rowOf('RE-2026-0001')).queryByText(deSales.invoices.paymentState.credited)).not.toBeInTheDocument()
  })

  // AUT-1588: the CSV is built from the rendered cells, so it carries the same terms.
  it('exports Offen and Gutgeschrieben for FINALIZED and ISSUED rows, never Abgeschlossen or Ausgestellt', async () => {
    serveInvoices(() => [
      makeInvoice({ id: 'inv-1', invoice_number: 'RE-2026-0010', status: 'FINALIZED', paid_amount: '0.00', outstanding_amount: '119.00' }),
      makeInvoice({ id: 'inv-2', invoice_number: 'RE-2026-0004', status: 'ISSUED', paid_amount: '0.00', outstanding_amount: '119.00' }),
      makeInvoice({ id: 'inv-9', invoice_number: 'RE-2026-0009', status: 'FINALIZED', paid_amount: '0.00', outstanding_amount: '0.00', credited_amount: '119.00' }),
    ])
    renderPage('/sales/invoices')

    await screen.findByText('RE-2026-0009')
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.exportCsv }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
    const csv = await vi.mocked(triggerBlobDownload).mock.calls.at(-1)![0].text()
    const lineOf = (number: string) => csv.split(/\r?\n/).find((line) => line.includes(number)) ?? ''

    expect(lineOf('RE-2026-0010')).toContain(deSales.invoices.paymentState.open)
    expect(lineOf('RE-2026-0004')).toContain(deSales.invoices.paymentState.open)
    expect(lineOf('RE-2026-0009')).toContain(deSales.invoices.paymentState.credited)
    expect(csv).not.toContain('Abgeschlossen')
    expect(csv).not.toContain('Ausgestellt')
  })
})
