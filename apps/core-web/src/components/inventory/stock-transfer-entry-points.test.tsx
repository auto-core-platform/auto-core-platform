import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import StockTransferList from '@/pages/stock-transfers/StockTransferList'
import { registerGermanUiForTests } from '@/test/german-ui'
import errorsDe from '../../../../../locales/de/errors.json'
import deInventory from '../../../../../locales/de/inventory.json'
import { InventoryOtherSitesCard } from './InventoryOtherSitesCard'

registerGermanUiForTests()

vi.mock('@/features/dashboard-widgets/AddToDashboardButton', () => ({ AddToDashboardButton: () => null }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { userId: 'user-1', activeRole: 'ADMIN', activeSiteId: 'site-w', activeTenant: { id: 't1' } } }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const copy = deInventory.stockTransfers.create
const list = deInventory.stockTransfers.list
const submitLabel = deInventory.actions.submitRequest
const NOTE = 'Kunde wartet'
const sites = [
  { id: 'site-w', code: 'W', name: 'Wien', legalEntityId: 'le-1', legalEntityName: 'Werk' },
  { id: 'site-g', code: 'G', name: 'Graz', legalEntityId: 'le-1', legalEntityName: 'Werk' },
]
const part = { id: 'item-1', sku: 'OF-1', name: 'Ölfilter', unit: 'pcs' }
const order = { id: 'order-1', order_number: 'WO-1', customer_name: 'Huber', status: 'OPEN' }
const created = { id: 'transfer-1', transferNumber: 'TR-9', fromSiteId: 'site-g', toSiteId: 'site-w', lines: [] }

const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

let answer: () => Promise<Response>
let posts: unknown[] = []

beforeEach(() => {
  posts = []
  answer = async () => http(201, created)
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path === '/api/sites' || path === '/api/me/sites') return http(200, sites)
    if (path.startsWith('/api/inventory/stock-at-site')) return http(200, [])
    if (path.startsWith('/api/inventory/locations')) return http(200, [{ id: 'bin-1', code: 'A-01', name: 'A-01', type: 'bin' }])
    if (path.includes('/stock-other-sites')) {
      return http(200, [{ site_id: 'site-g', site_code: 'G', site_name: 'Graz', quantity_available: 12 }])
    }
    if (path.startsWith('/api/inventory')) {
      return http(200, { data: [part], meta: { total: 1, page: 1, pageSize: 8, pageCount: 1 } })
    }
    if (path.startsWith('/api/workshop/orders')) {
      return http(200, { data: [order], meta: { total: 1, page: 1, pageSize: 20, pageCount: 1 } })
    }
    if (path.startsWith('/api/stock-transfers') && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)))
      return answer()
    }
    return http(200, [])
  })
})

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/article" element={<InventoryOtherSitesCard item={part} canRequest />} />
            <Route path="/stock-transfers" element={<StockTransferList />} />
            <Route path="/stock-transfers/:id" element={<p>confirmed-transfer</p>} />
          </Routes>
        </MemoryRouter>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

async function fillContext() {
  fireEvent.change(document.getElementById('transfer-needed-by')!, { target: { value: '22.12.2099' } })
  fireEvent.click(document.getElementById('transfer-workshop-order')!)
  fireEvent.click(await screen.findByRole('option', { name: /WO-1/ }))
  fireEvent.change(screen.getByLabelText(copy.note), { target: { value: NOTE } })
  fireEvent.change(screen.getByRole('textbox', { name: copy.requestedQtyAria.replace('{{sku}}', part.sku) }), {
    target: { value: '7' },
  })
  fireEvent.click(await screen.findByRole('combobox', { name: copy.sourceBinAria.replace('{{sku}}', part.sku) }))
  fireEvent.click(await screen.findByRole('option', { name: /A-01/ }))
}

async function openFromArticle() {
  renderAt('/article')
  fireEvent.click(await screen.findByRole('button', { name: /Umlagerung aus Graz/ }))
  await waitFor(() => expect(screen.getByLabelText(copy.toSite)).toHaveTextContent('Wien'))
  await fillContext()
}

async function openFromList() {
  renderAt('/stock-transfers')
  fireEvent.click(await screen.findByRole('button', { name: list.newTransfer }))
  fireEvent.click(await screen.findByLabelText(copy.fromSite))
  fireEvent.click(await screen.findByRole('option', { name: 'Graz (G)' }))
  fireEvent.change(screen.getByLabelText(copy.addParts), { target: { value: 'OF' } })
  fireEvent.click(await screen.findByRole('option', { name: /OF-1/, hidden: true }))
  await fillContext()
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: submitLabel }))

const expected = {
  fromSiteId: 'site-g',
  toSiteId: 'site-w',
  lines: [{ catalogItemId: 'item-1', requestedQty: 7, sourceLocationId: 'bin-1' }],
  note: NOTE,
  neededBy: '2099-12-22',
  workshopOrderId: 'order-1',
}

function expectEntriesKept() {
  const dialog = screen.getByRole('dialog')
  expect(within(dialog).getByRole('textbox', { name: /OF-1/ })).toHaveValue('7')
  expect(within(dialog).getByLabelText(copy.note)).toHaveValue(NOTE)
  expect(document.getElementById('transfer-needed-by')).toHaveValue('22.12.2099')
  expect(document.getElementById('transfer-workshop-order')).toHaveTextContent('WO-1')
  expect(within(dialog).getByRole('combobox', { name: copy.sourceBinAria.replace('{{sku}}', part.sku) })).toHaveTextContent('A-01')
}

describe('stock transfer request from the article page and from the list (AUT-3544)', () => {
  it.each([
    ['article page', openFromArticle],
    ['list', openFromList],
  ])('%s sends order, needed-by date, note and source bin', async (_entry, open) => {
    await open()
    submit()
    expect(await screen.findByText('confirmed-transfer')).toBeInTheDocument()
    expect(posts).toEqual([expected])
  })

  it.each([
    ['a server error', async () => http(500, {}), copy.failed],
    ['a lost response', async () => Promise.reject(new TypeError('Failed to fetch')), copy.createUnconfirmed],
    [
      'a needed-by date in the past',
      async () => http(400, { code: 'STOCK_TRANSFER_NEEDED_BY_IN_PAST' }),
      errorsDe.codes.STOCK_TRANSFER_NEEDED_BY_IN_PAST,
    ],
    ['a missing permission', async () => http(403, { message: 'Geheim' }), errorsDe.codes.HTTP_403],
  ])('article page keeps the dialog and every entry after %s', async (_case, failure, message) => {
    answer = failure
    await openFromArticle()
    submit()
    expect(await screen.findByTestId('transfer-create-refused')).toHaveTextContent(message)
    expectEntriesKept()

    answer = async () => http(201, created)
    submit()
    expect(await screen.findByText('confirmed-transfer')).toBeInTheDocument()
    expect(posts).toEqual([expected, expected])
  })

  it('article page sends once and cannot be closed while the server has not answered', async () => {
    let release: (response: Response) => void = () => {}
    answer = () => new Promise((resolve) => (release = resolve))
    await openFromArticle()
    submit()
    submit()
    const button = screen.getByRole('button', { name: submitLabel })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expectEntriesKept()
    await waitFor(() => expect(posts).toHaveLength(1))

    release(http(201, created))
    expect(await screen.findByText('confirmed-transfer')).toBeInTheDocument()
  })
})
