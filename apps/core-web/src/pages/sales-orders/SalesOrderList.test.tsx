import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import deEnums from '../../../../../locales/de/enums.json'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'

import { fetchWithAuth } from '@/api/client'
import { fetchSearchGroups } from '@/api/search'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { createEchoSafeInvalidator } from '@/features/realtime/echo-safe-invalidator'
import { getQueryKeysToInvalidateForEntityType } from '@/features/realtime/dashboard-entity-map'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deCommon from '../../../../../locales/de/common.json'
import deSales from '../../../../../locales/de/sales.json'
import errorsDe from '../../../../../locales/de/errors.json'
import SalesOrderList from './SalesOrderList'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/api/search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/search')>()),
  fetchSearchGroups: vi.fn(),
}))
const collective = vi.hoisted(() => ({ enabled: false }))
vi.mock('@/api/auth-session', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/auth-session')>()
  return {
    ...original,
    useAuthSession: (...args: Parameters<typeof original.useAuthSession>) => {
      const session = original.useAuthSession(...args)
      return collective.enabled ? { ...session, data: { ...session.data, counterCollectiveBillingEnabled: true } } : session
    },
  }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

const customer = {
  id: 'cust-1',
  type: 'COMPANY' as const,
  company_name: 'Example GmbH',
  first_name: 'Erika',
  last_name: 'Example',
  email: 'contact@example.test',
}

function createOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'so-draft',
    order_number: 'SO-2026-0001',
    status: 'DRAFT',
    customer_id: customer.id,
    customer,
    vehicle: null,
    total_amount: '100.00',
    items: [],
    invoice: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

let orders = [createOrder()]

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="loc">{`${location.pathname}${location.search}`}</div>
}

function renderList(initialPath = '/sales-orders', client?: QueryClient) {
  const queryClient = client ?? new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return {
    client: queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <SavedViewsProvider userKey="test-user">
          <DashboardWidgetsProvider userKey="test-user">
            <MemoryRouter initialEntries={[initialPath]}>
              <SalesOrderList />
              <EntityActionConfirmHost />
              <LocationProbe />
            </MemoryRouter>
          </DashboardWidgetsProvider>
        </SavedViewsProvider>
      </QueryClientProvider>,
    ),
  }
}

function salesOrderRequests() {
  return vi.mocked(fetchWithAuth).mock.calls.map((call) => String(call[0])).filter((url) => url.includes('/api/sales-orders') && !url.includes('/capped-count'))
}

let restoreLayout: () => void

beforeEach(() => {
  restoreLayout = mockListLayout()
  orders = [createOrder()]
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path.includes('/api/sales-orders/') && init?.method === 'DELETE') {
      return http(403, { statusCode: 403, message: 'Forbidden resource' })
    }
    if (path.includes('/capped-count')) {
      return http(200, { count: orders.length, isCapped: false, scopeContextDigest: 'vitest-digest' })
    }
    if (path.includes('pagination=cursor')) {
      return http(200, {
        data: orders,
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: 'vitest-digest' },
      })
    }
    if (path.startsWith('/api/sales-orders')) {
      return http(200, {
        data: orders,
        meta: { total: orders.length, page: 1, pageSize: 10, pageCount: 1 },
      })
    }
    return http(404, {})
  })
})

afterEach(() => {
  collective.enabled = false
  restoreLayout()
})

afterAll(settleVirtualizerTimers)

describe('SalesOrderList quotes (AUT-3370)', () => {
  it('WHEN a quote is past its validity THEN it reads as expired, else as quote', async () => {
    orders = [
      createOrder({ id: 'so-old', status: 'QUOTE', quote_valid_until: '2000-01-01T00:00:00.000Z' }),
      createOrder({ id: 'so-new', order_number: 'SO-2026-0002', status: 'QUOTE', quote_valid_until: '2999-01-01T00:00:00.000Z' }),
    ]
    renderList()

    // Waits for the text: looking for a row by its name takes too long to repeat within a second.
    await screen.findByText('SO-2026-0001')
    const old = screen.getByRole('row', { name: /SO-2026-0001/i })
    expect(old).toHaveTextContent(deEnums.status.QUOTE_EXPIRED)
    expect(screen.getByRole('row', { name: /SO-2026-0002/i })).toHaveTextContent(deEnums.status.QUOTE)
    expect(screen.getByRole('link', { name: deSales.orders.list.newQuote })).toHaveAttribute('href', '/sales-orders/new?quote=1')
  })
})

describe('SalesOrderList delete', () => {
  it('delete hidden for non-draft', async () => {
    orders = [createOrder({ id: 'so-confirmed', status: 'CONFIRMED' })]
    renderList()

    await screen.findByText('SO-2026-0001')
    const row = screen.getByRole('row', { name: /SO-2026-0001/i })
    fireEvent.contextMenu(row)
    expect(screen.queryByRole('button', { name: deSales.shared.delete })).not.toBeInTheDocument()
    expect(document.querySelector('[data-action-id="salesOrder.delete"]')).toBeNull()
  })

  it('delete 403 shown', async () => {
    renderList()

    const row = await screen.findByRole('row', { name: /SO-2026-0001/i })
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('button', { name: deSales.shared.delete }))

    const alert = await screen.findByRole('alertdialog')
    fireEvent.click(within(alert).getByRole('button', { name: deSales.shared.delete }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errorsDe.codes.HTTP_403))
    expect(screen.getByText('SO-2026-0001')).toBeInTheDocument()
  })
})

describe('SalesOrderList infinite mode', () => {
  // A saved view sorted by customer must keep offset paging, the same sort and filters, and its href.
  it('customer sort stays offset', async () => {
    const href = '/sales-orders?sortField=customer&sortDirection=asc&filter_status=CONFIRMED&page=2&pageSize=10'
    const { client } = renderList(href)

    await screen.findByText('SO-2026-0001')
    const request = salesOrderRequests().at(-1) ?? ''
    const params = new URL(request, 'http://acp.test').searchParams
    expect(params.get('pagination')).toBeNull()
    expect(params.get('sortField')).toBe('customer.last_name')
    expect(params.get('sortDirection')).toBe('asc')
    expect(params.get('status')).toBe('CONFIRMED')
    expect(params.get('page')).toBe('2')
    expect(params.get('pageSize')).toBe('10')
    expect(screen.getByTestId('loc')).toHaveTextContent('sortField=customer')
    expect(screen.getByTestId('loc')).toHaveTextContent('filter_status=CONFIRMED')
    expect(screen.getByTestId('loc')).toHaveTextContent('page=2')
    const salesKeys = client.getQueryCache().getAll().filter((query) => query.queryKey[0] === 'sales-orders')
    expect(salesKeys.some((query) => query.queryKey.includes('vitest-digest'))).toBe(true)
  })

  // A realtime event must not replace the rows already on screen.
  it('salesOrders_explicit_realtime_refresh', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    renderList('/sales-orders', client)
    await screen.findByText('SO-2026-0001')
    const callsBefore = vi.mocked(fetchWithAuth).mock.calls.length

    orders = [createOrder({ id: 'so-new', order_number: 'SO-2026-0099' })]
    act(() => {
      for (const queryKey of getQueryKeysToInvalidateForEntityType('SALES_ORDER')) {
        createEchoSafeInvalidator(client).invalidate(queryKey)
      }
    })

    expect(await screen.findByRole('button', { name: deCommon.dataTable.refreshList })).toBeInTheDocument()
    expect(screen.getByText('SO-2026-0001')).toBeInTheDocument()
    expect(screen.queryByText('SO-2026-0099')).not.toBeInTheDocument()
    expect(vi.mocked(fetchWithAuth).mock.calls).toHaveLength(callsBefore)
  })

  // Missing sales.order.read is a permission state, not a retryable load error.
  it('403 no retry', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      if (String(url).includes('/api/sales-orders')) {
        return http(403, { statusCode: 403, code: 'HTTP_403', message: 'Forbidden' })
      }
      return http(404, {})
    })
    renderList()

    expect(await screen.findByRole('alert')).toHaveTextContent(deCommon.dataTable.loading.noPermission)
    expect(screen.queryByRole('button', { name: deCommon.dataTable.loading.retry })).not.toBeInTheDocument()
    expect(salesOrderRequests()).toHaveLength(1)
  })

  // Regression guard (AUT-1111): explanatory subtitle under the page title violates Kompakte Texte.
  it('omits the explanatory subtitle while keeping title and new order action', async () => {
    renderList()

    expect(await screen.findByRole('heading', { level: 1, name: deSales.orders.list.title })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: deSales.orders.list.newOrder })).toBeInTheDocument()
    expect(screen.queryByText(deSales.orders.list.description)).not.toBeInTheDocument()
  })

  // Regression guard (AUT-1112): filtered sales-order list shows status once in toolbar and omits repeated row badge; multi-status & unfiltered keep row badges.
  it('shows the active status in the toolbar and omits the repeated row badge when filtered to CONFIRMED, while multi-status and unfiltered keep row badges', async () => {
    orders = [
      createOrder({ id: 'so-1', order_number: 'SO-2026-0001', status: 'CONFIRMED' }),
      createOrder({ id: 'so-2', order_number: 'SO-2026-0002', status: 'CONFIRMED' }),
    ]
    renderList('/sales-orders?filter_status=CONFIRMED')

    await screen.findByText('SO-2026-0001')
    expect(screen.getByTestId('sales-order-quick-filter-CONFIRMED')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByText('Bestätigt')).toHaveLength(1)
    expect(screen.queryByRole('columnheader', { name: deSales.orders.list.columns.status })).not.toBeInTheDocument()

    cleanup()
    orders = [
      createOrder({ id: 'so-1', order_number: 'SO-2026-0001', status: 'CONFIRMED' }),
      createOrder({ id: 'so-2', order_number: 'SO-2026-0002', status: 'DRAFT' }),
    ]
    renderList('/sales-orders?filter_status=CONFIRMED,DRAFT')

    await screen.findByText('SO-2026-0001')
    expect(screen.getByRole('columnheader', { name: deSales.orders.list.columns.status })).toBeInTheDocument()
    // Quick filter button plus row badge each.
    expect(screen.getAllByText('Bestätigt')).toHaveLength(2)
    expect(screen.getAllByText('Entwurf')).toHaveLength(2)

    cleanup()
    renderList('/sales-orders')

    await screen.findByText('SO-2026-0001')
    expect(screen.getAllByText('Bestätigt')).toHaveLength(2)
    expect(screen.getAllByText('Entwurf')).toHaveLength(2)
  })

  it('WHEN the Offen quick filter is clicked THEN all non-invoiced statuses are requested and kept in the URL', async () => {
    renderList()
    fireEvent.click(await screen.findByTestId('sales-order-quick-filter-open'))

    await waitFor(() => expect(screen.getByTestId('sales-order-quick-filter-open')).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByTestId('sales-order-quick-filter-INVOICED')).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() => expect(decodeURIComponent(screen.getByTestId('loc').textContent ?? '')).toContain('filter_status=QUOTE,DRAFT,CONFIRMED,IN_PROGRESS,COMPLETED'))
    await waitFor(() => {
      const last = new URL(salesOrderRequests().at(-1) ?? '', 'http://acp.test')
      expect(last.searchParams.get('status')).toBe('QUOTE,DRAFT,CONFIRMED,IN_PROGRESS,COMPLETED')
    })
  })

  it('WHEN collective billing is on THEN "Offen" holds "Geliefert" too, and its chips switch everything off again (AUT-4530)', async () => {
    collective.enabled = true
    renderList()
    fireEvent.click(await screen.findByTestId('sales-order-quick-filter-open'))
    const location = () => decodeURIComponent(screen.getByTestId('loc').textContent ?? '')
    await waitFor(() => expect(location()).toContain('filter_status=QUOTE,DRAFT,CONFIRMED,IN_PROGRESS,COMPLETED,DELIVERED'))

    for (const status of ['QUOTE', 'DRAFT', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'DELIVERED']) {
      const chip = () => screen.getByTestId(`sales-order-quick-filter-${status}`)
      expect(chip()).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(chip())
      await waitFor(() => expect(chip()).toHaveAttribute('aria-pressed', 'false'))
    }
    await waitFor(() => expect(location()).not.toContain('filter_status'))
  })

  it('WHEN collective billing is off THEN there is no "Geliefert" chip, but a link with it stays removable', async () => {
    renderList('/sales-orders?filter_status=DELIVERED')
    await screen.findByTestId('sales-order-quick-filter-open')
    expect(screen.queryByTestId('sales-order-quick-filter-DELIVERED')).toBeNull()
    expect(screen.getAllByText(deEnums.status.DELIVERED).length).toBeGreaterThan(0)
  })

  it('WHEN two single statuses are selected THEN both are sent, and clicking one again removes it', async () => {
    renderList()
    fireEvent.click(await screen.findByTestId('sales-order-quick-filter-CONFIRMED'))
    fireEvent.click(screen.getByTestId('sales-order-quick-filter-IN_PROGRESS'))

    await waitFor(() => expect(decodeURIComponent(screen.getByTestId('loc').textContent ?? '')).toContain('filter_status=CONFIRMED,IN_PROGRESS'))
    fireEvent.click(screen.getByTestId('sales-order-quick-filter-CONFIRMED'))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('filter_status=IN_PROGRESS'))
    expect(screen.getByTestId('sales-order-quick-filter-CONFIRMED')).toHaveAttribute('aria-pressed', 'false')
  })

  it('WHEN the Zurücksetzen action is used THEN the status filter leaves the URL', async () => {
    renderList('/sales-orders?filter_status=CONFIRMED,DRAFT')
    fireEvent.click(await screen.findByRole('button', { name: deCommon.dataTable.reset }))

    await waitFor(() => expect(screen.getByTestId('loc')).not.toHaveTextContent('filter_status'))
    expect(screen.getByTestId('sales-order-quick-filter-CONFIRMED')).toHaveAttribute('aria-pressed', 'false')
  })

  it('WHEN no order matches the status filter THEN the empty state shows and the filter stays removable', async () => {
    orders = []
    renderList('/sales-orders?filter_status=INVOICED')

    expect(await screen.findByText(deCommon.dataTable.noResults)).toBeInTheDocument()
    expect(screen.getByTestId('sales-order-quick-filter-INVOICED')).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('SalesOrderList search suggestions (AUT-3365)', () => {
  it('WHEN "Hubber" finds nothing THEN "Meinten Sie" offers the customer and a click searches the list for it', async () => {
    orders = []
    vi.mocked(fetchSearchGroups).mockImplementation(async function* () {
      yield { type: 'customer', results: [{ type: 'customer', id: 'c-1', title: 'Johanna Huber', subtitle: null, href: '/customers/c-1', score: 0.3, fuzzy: true }] }
    })

    renderList('/sales-orders?search=Hubber')

    const suggestions = await screen.findByTestId('list-suggestions')
    expect(suggestions).toHaveTextContent(deCommon.dataTable.didYouMean)
    expect(vi.mocked(fetchSearchGroups).mock.calls[0].slice(0, 2)).toEqual(['Hubber', ['customer']])
    fireEvent.click(within(suggestions).getByRole('button', { name: 'Johanna Huber' }))

    await waitFor(() => {
      const request = new URL(salesOrderRequests().at(-1) ?? '', 'http://acp.test')
      expect(request.searchParams.get('search')).toBe('Johanna Huber')
    })
  })

  it('WHEN the only suggestion equals the search term THEN no suggestion is shown', async () => {
    orders = []
    vi.mocked(fetchSearchGroups).mockImplementation(async function* () {
      yield { type: 'customer', results: [{ type: 'customer', id: 'c-1', title: 'Johanna Huber', subtitle: null, href: '/customers/c-1', score: 1 }] }
    })

    renderList('/sales-orders?search=johanna%20huber')

    expect(await screen.findByText(deCommon.dataTable.noMatches.replace('{{term}}', 'johanna huber'))).toBeInTheDocument()
    await waitFor(() => expect(fetchSearchGroups).toHaveBeenCalledWith('johanna huber', ['customer'], expect.anything()))
    await act(async () => {})
    expect(screen.queryByTestId('list-suggestions')).not.toBeInTheDocument()
  })

  it('WHEN nothing similar exists THEN only the empty state shows', async () => {
    orders = []
    vi.mocked(fetchSearchGroups).mockImplementation(async function* () {})

    renderList('/sales-orders?search=%25%25')

    expect(await screen.findByText(deCommon.dataTable.noMatches.replace('{{term}}', '%%'))).toBeInTheDocument()
    expect(screen.queryByTestId('list-suggestions')).not.toBeInTheDocument()
  })
})
