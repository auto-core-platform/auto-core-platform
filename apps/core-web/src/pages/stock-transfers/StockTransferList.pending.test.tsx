import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { INTERACTION_LOADING_TIMINGS } from '@/features/interaction/loading-timings'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { i18n } from '@/lib/i18n'
import deCommon from '../../../../../locales/de/common.json'
import deInventory from '../../../../../locales/de/inventory.json'
import errorsDe from '../../../../../locales/de/errors.json'
import StockTransferList from './StockTransferList'

vi.mock('@/features/dashboard-widgets/AddToDashboardButton', () => ({ AddToDashboardButton: () => null }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/api/inventory', async () => {
  const actual = await vi.importActual<typeof import('@/api/inventory')>('@/api/inventory')
  return {
    ...actual,
    useInventory: () => ({
      data: { data: [{ id: 'item-1', sku: 'OF-1', name: 'Ölfilter' }] },
      isFetching: false,
    }),
  }
})
const authSession = vi.hoisted(() => ({ activeSiteId: null as string | null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { userId: 'user-1', activeRole: 'ADMIN', activeSiteId: authSession.activeSiteId } }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const copy = deInventory.stockTransfers
const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

const sites = [
  { id: 'site-w', code: 'W', name: 'Wien', legalEntityId: 'le-1', legalEntityName: 'Werk' },
  { id: 'site-g', code: 'G', name: 'Graz', legalEntityId: 'le-1', legalEntityName: 'Werk' },
]

const part = {
  id: 'item-1',
  sku: 'OF-1',
  name: 'Ölfilter',
  brand: '',
  price: 19.5,
  status: 'IN_STOCK',
  quantity_available: 4,
  warehouse_location: '',
}

const confirmed = {
  id: 'transfer-1',
  transferNumber: 'TR-9',
  fromSiteId: 'site-w',
  fromSiteName: 'Wien',
  toSiteId: 'site-g',
  toSiteName: 'Graz',
  status: 'REQUESTED',
  version: 1,
  requestedByUserId: 'user-1',
  requestedByMe: false,
  approvedByUserId: null,
  shippedByUserId: null,
  receivedByUserId: null,
  rejectReason: null,
  cancelReason: null,
  createdAt: '2026-11-08T00:00:00.000Z',
  updatedAt: '2026-11-08T00:00:00.000Z',
  lines: [{ id: 'line-1', requestedQty: 2 }],
}

let transfers: unknown[] = []
let post: Response | Promise<Response> = http(500, {})
let posts: unknown[] = []
let listGate: Promise<Response> | null = null

const pastSkeleton = () => act(() => new Promise((done) => setTimeout(done, 350)))
const activatedSkeleton = () => document.querySelector('tbody .animate-pulse')

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
      <MemoryRouter initialEntries={['/stock-transfers']}>
        <Routes>
          <Route path="/stock-transfers" element={<StockTransferList />} />
          <Route path="/stock-transfers/:id" element={<p>confirmed-transfer</p>} />
        </Routes>
      </MemoryRouter>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

async function submitTransfer(clicks = 1) {
  fireEvent.click(await screen.findByRole('button', { name: copy.list.newTransfer }))
  fireEvent.click(await screen.findByLabelText(copy.create.fromSite))
  fireEvent.click(await screen.findByRole('option', { name: 'Wien (W)' }))
  fireEvent.click(screen.getByLabelText(copy.create.toSite))
  fireEvent.click(await screen.findByRole('option', { name: 'Graz (G)' }))
  fireEvent.change(screen.getByLabelText(copy.create.addParts), { target: { value: 'OF' } })
  const partButton = await screen.findByRole('option', { name: /OF-1/, hidden: true })
  fireEvent.click(partButton)
  const submit = screen.getByRole('button', { name: deInventory.actions.submitRequest })
  await act(() => {
    for (let click = 0; click < clicks; click += 1) submit.click()
  })
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
}

beforeEach(() => {
  transfers = []
  posts = []
  listGate = null
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path === '/api/sites') return http(200, sites)
    if (path === '/api/me/sites') return http(200, [])
    if (path.startsWith('/api/inventory/stock-at-site')) return http(200, [])
    if (path.startsWith('/api/inventory')) {
      return http(200, { data: [part], meta: { total: 1, page: 1, pageSize: 8, pageCount: 1 } })
    }
    if (path.startsWith('/api/stock-transfers') && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)))
      return post
    }
    if (path.startsWith('/api/stock-transfers')) return listGate ?? http(200, transfers)
    return http(200, [])
  })
})

describe('StockTransferList create behind a pending row (ADR-0036 R1)', () => {
  it('shows the sites without a number or quantity, then opens the server transfer once', async () => {
    let release: (response: Response) => void = () => {}
    post = new Promise((resolve) => {
      release = resolve
    })
    renderList()
    await submitTransfer()

    const pending = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(pending).toHaveLength(1)
    expect(pending[0]).toHaveTextContent('Wien')
    expect(pending[0]).toHaveTextContent('Graz')
    expect(pending[0]).not.toHaveTextContent('TR-9')
    expect(pending[0]).not.toHaveTextContent('2')
    expect(pending[0]).toHaveAttribute('aria-disabled', 'true')
    expect(within(pending[0]).queryByRole('link')).not.toBeInTheDocument()

    transfers = [confirmed]
    release(http(201, confirmed))
    expect(await screen.findByText('confirmed-transfer')).toBeInTheDocument()
    expect(screen.getAllByText('confirmed-transfer')).toHaveLength(1)
  })

  it('keeps the shell on 403 and shows the permission text without the server body', async () => {
    post = http(403, { message: 'Geheim' })
    renderList()
    await submitTransfer()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(errorsDe.codes.HTTP_403)
    expect(screen.queryByText('Geheim')).not.toBeInTheDocument()
    expect(screen.getByText('Wien')).toBeInTheDocument()
    expect(screen.queryByText('confirmed-transfer')).not.toBeInTheDocument()
    expect(screen.queryByText('TR-9')).not.toBeInTheDocument()
  })

  // AUT-2701: "Bearbeiten" after any refusal reopens the dialog with sites and parts as entered.
  it('AUT-2701: Bearbeiten after a 500 reopens the dialog with sites and parts and posts once', async () => {
    post = http(500, {})
    renderList()
    await submitTransfer()

    fireEvent.click(await screen.findByRole('button', { name: deCommon.dataTable.loading.edit }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('transfer-create-refused')).toBeInTheDocument()
    expect(within(dialog).getByText('Wien (W)')).toBeInTheDocument()
    expect(within(dialog).getByText('Graz (G)')).toBeInTheDocument()
    expect(within(dialog).getByText(/OF-1/)).toBeInTheDocument()
    expect(posts).toHaveLength(1)
  })

  it('shows the pending transfer while the first list load is still unresolved', async () => {
    vi.useFakeTimers()
    try {
      let releaseList!: (value: Response) => void
      listGate = new Promise((done) => { releaseList = done })
      post = new Promise(() => {})
      renderList()
      fireEvent.click(screen.getByRole('button', { name: copy.list.newTransfer }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.click(screen.getByLabelText(copy.create.fromSite))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.click(screen.getByRole('option', { name: 'Wien (W)' }))
      fireEvent.click(screen.getByLabelText(copy.create.toSite))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.click(screen.getByRole('option', { name: 'Graz (G)' }))
      fireEvent.change(screen.getByLabelText(copy.create.addParts), { target: { value: 'OF' } })
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.click(screen.getByRole('option', { name: /OF-1/, hidden: true }))
      await act(async () => { await vi.advanceTimersByTimeAsync(INTERACTION_LOADING_TIMINGS.skeletonDelayMs) })
      expect(activatedSkeleton()).not.toBeNull()

      fireEvent.click(screen.getByRole('button', { name: deInventory.actions.submitRequest }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })

      expect(screen.getByText('Wien')).toBeInTheDocument()
      expect(activatedSkeleton()).toBeNull()
      expect(screen.queryByText('TR-9')).not.toBeInTheDocument()
      expect(posts).toHaveLength(1)
      releaseList(http(200, []))
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends one create when the submit button is clicked twice', async () => {
    post = new Promise(() => {})
    renderList()
    await submitTransfer(2)
    await pastSkeleton()
    expect(posts).toHaveLength(1)
    expect(screen.getAllByText('Wien')).toHaveLength(1)
  })

  // AUT-1282: the active site must still be named, otherwise "Von" shows only dashes for the own site.
  it('shows both site names even when the active site is the source site', async () => {
    authSession.activeSiteId = 'site-w'
    transfers = [confirmed]
    try {
      renderList()

      await screen.findByText('TR-9')
      expect(screen.getByText('Wien')).toBeInTheDocument()
      expect(screen.getByText('Graz')).toBeInTheDocument()
      expect(screen.queryByText('—')).not.toBeInTheDocument()
    } finally {
      authSession.activeSiteId = null
    }
  })

  it('finds transfers by the source site name in the list search', async () => {
    transfers = [
      confirmed,
      { ...confirmed, id: 'transfer-2', transferNumber: 'TR-10', fromSiteId: 'site-l', fromSiteName: 'Linz' },
    ]
    renderList()
    await screen.findByText('TR-9')
    await screen.findByText('TR-10')

    fireEvent.change(screen.getByPlaceholderText(copy.list.searchPlaceholder), { target: { value: 'Wien' } })

    await waitFor(() => expect(screen.queryByText('TR-10')).not.toBeInTheDocument())
    expect(screen.getByText('TR-9')).toBeInTheDocument()
  })

  // AUT-1664: partial, case-insensitive match over number, sites, translated status and part numbers.
  it.each([
    ['a part of the number', '0003', 'TR-2026-0003'],
    ['the destination site', 'graz', 'TR-2026-0003'],
    ['the translated status', 'versendet', 'TR-2026-0003'],
    ['the part number of a position', 'of-1007', 'TR-2026-0003'],
  ])('finds the transfer by %s', async (_label, term, number) => {
    transfers = [
      { ...confirmed, id: 'transfer-3', transferNumber: 'TR-2026-0003', status: 'SHIPPED', lines: [{ id: 'l', sku: 'OF-1007', requestedQty: 1 }] },
      { ...confirmed, id: 'transfer-4', transferNumber: 'TR-2026-0004', toSiteName: 'Linz', lines: [{ id: 'm', sku: 'BR-1', requestedQty: 1 }] },
    ]
    renderList()
    await screen.findByText('TR-2026-0004')

    fireEvent.change(screen.getByPlaceholderText(copy.list.searchPlaceholder), { target: { value: term } })

    await waitFor(() => expect(screen.queryByText('TR-2026-0004')).not.toBeInTheDocument())
    expect(screen.getByText(number)).toBeInTheDocument()
  })

  it('shows the empty state when nothing matches the search', async () => {
    transfers = [confirmed]
    renderList()
    await screen.findByText('TR-9')

    fireEvent.change(screen.getByPlaceholderText(copy.list.searchPlaceholder), { target: { value: 'zzz-none' } })

    await waitFor(() => expect(screen.queryByText('TR-9')).not.toBeInTheDocument())
    expect(screen.getByText(deCommon.dataTable.noMatches.replace('{{term}}', 'zzz-none'))).toBeInTheDocument()
  })
})

describe('StockTransferList parts popover', () => {
  // Lazy locale bundles keep arriving after the page load; each one gives the page a new `t`.
  it('WHEN a locale bundle arrives while the parts popover is open THEN the popover stays open', async () => {
    const line = (id: string, sku: string) => ({ id, catalogItemId: `cat-${id}`, sku, name: `Teil ${sku}`, requestedQty: '2.000' })
    transfers = [{ ...confirmed, lines: [line('a', 'BP-1'), line('b', 'ZK-2')] }]
    renderList()
    const more = await screen.findByRole('button', { name: '+1 weitere' })
    fireEvent.click(more)
    expect(await screen.findByText('Teil ZK-2')).toBeInTheDocument()

    act(() => {
      i18n.addResourceBundle('de', 'late-bundle', { key: 'x' })
    })

    expect(screen.getByText('Teil ZK-2')).toBeInTheDocument()
    expect(more).toBeInTheDocument()
  })
})
