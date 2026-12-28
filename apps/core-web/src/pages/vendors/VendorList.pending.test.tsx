import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toAccess } from '@/access/access'
import { ROLE_PERMISSIONS } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'

import { fetchWithAuth } from '@/api/client'
import { INTERACTION_LOADING_TIMINGS } from '@/features/interaction/loading-timings'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import errorsDe from '../../../../../locales/de/errors.json'
import VendorList from './VendorList'

let withoutPurchaseOrder = false
let asAccounting = false
const vendorOnlyAccess = () =>
  toAccess({
    permissions: ROLE_PERMISSIONS.ADMIN.filter((permission) => permission !== 'purchase.order.create'),
    uiProfile: 'STANDARD',
    permissionsVersion: 'test-vendor-only',
  })
vi.mock('@/access/use-access', () => ({ useAccess: () => (asAccounting ? accessForRole('ACCOUNTING') : withoutPurchaseOrder ? vendorOnlyAccess() : accessForRole('ADMIN')) }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const copy = deFinance.vendors
const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

type VendorRow = {
  id: string
  name: string
  email: string
  account_number: string
  supportedBrands: []
  createdAt: string
  updatedAt: string
  search_match?: { field: 'contact'; value: string }
}

let vendors: VendorRow[]
let post: Response | Promise<Response>
let posts: unknown[]
let listGate: { promise: Promise<Response>; resolve: (value: Response) => void } | null

const pastSkeleton = () => act(() => new Promise((done) => setTimeout(done, 350)))
const activatedSkeleton = () => document.querySelector('tbody .animate-pulse')

/** A non-cursor sort keeps the paged offset list whose refetch lifecycle these tests cover (AUT-961). */
const OFFSET_LIST = '/vendors?sortField=email&sortDirection=asc'

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

function renderList(initialEntry = OFFSET_LIST) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[initialEntry]}>
            <VendorList />
            <LocationProbe />
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

async function submitVendor(clicks = 1) {
  fireEvent.click(await screen.findByRole('button', { name: copy.list.create }))
  fireEvent.change(await screen.findByLabelText(deFinance.columns.name), { target: { value: 'Nordteile' } })
  fireEvent.change(screen.getByLabelText(deFinance.columns.email), { target: { value: 'nord@example.test' } })
  fireEvent.change(screen.getByLabelText(copy.dialog.accountNumber), { target: { value: 'K-88' } })
  const submit = screen.getByRole('button', { name: copy.dialog.saveVendor })
  await act(() => {
    for (let click = 0; click < clicks; click += 1) submit.click()
  })
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
}

const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)

beforeEach(() => {
  withoutPurchaseOrder = false
  asAccounting = false
  vendors = []
  posts = []
  listGate = null
  post = http(500, {})
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path.startsWith('/api/vendors') && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)))
      return post
    }
    if (path.startsWith('/api/vendors/payables') || path.startsWith('/api/vendors/duplicates')) return http(200, [])
    if (path.startsWith('/api/vendors')) {
      if (listGate) return listGate.promise
      return http(200, { data: vendors, meta: { total: vendors.length, page: 1, pageSize: 10, pageCount: 1 } })
    }
    if (path.startsWith('/api/brands')) {
      return http(200, { data: [], meta: { total: 0, page: 1, limit: 10, totalPages: 1 } })
    }
    return http(200, [])
  })
})

describe('VendorList search reason (AUT-3706)', () => {
  it('shows under the name why a row matches', async () => {
    vendors = [{
      id: 'vendor-1',
      name: 'Nordteile',
      email: 'nord@example.test',
      account_number: 'K-88',
      supportedBrands: [],
      createdAt: '2026-11-08T00:00:00.000Z',
      updatedAt: '2026-11-08T00:00:00.000Z',
      search_match: { field: 'contact', value: 'Petra Huber' },
    }]
    renderList()

    expect(await screen.findByText(`${copy.list.match.contact} Petra Huber`)).toBeInTheDocument()
  })
})

describe('VendorList create behind a pending row (ADR-0036 R1)', () => {
  it('shows the entered name without an account number, then one confirmed vendor', async () => {
    let release: (response: Response) => void = () => {}
    post = new Promise((resolve) => {
      release = resolve
    })
    renderList()
    await submitVendor()

    const pending = rows()
    expect(pending).toHaveLength(1)
    expect(pending[0]).toHaveTextContent('Nordteile')
    expect(pending[0]).toHaveTextContent('nord@example.test')
    expect(pending[0]).not.toHaveTextContent('K-88')
    expect(pending[0]).toHaveAttribute('aria-disabled', 'true')
    expect(within(pending[0]).queryByRole('link')).not.toBeInTheDocument()
    expect(within(pending[0]).queryByRole('button')).not.toBeInTheDocument()

    vendors = [{
      id: 'vendor-1',
      name: 'Nordteile',
      email: 'nord@example.test',
      account_number: 'K-88',
      supportedBrands: [],
      createdAt: '2026-11-08T00:00:00.000Z',
      updatedAt: '2026-11-08T00:00:00.000Z',
    }]
    release(http(201, { id: 'vendor-1' }))

    await waitFor(() => expect(screen.getAllByText('Nordteile')).toHaveLength(1))
    expect(rows()[0]).toHaveTextContent('K-88')
    expect(screen.queryByLabelText(deCommon.dataTable.loading.pendingRow)).not.toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('offers Open and Create order on the created toast and passes the new vendor id (AUT-1851)', async () => {
    post = http(201, { id: 'vendor-9' })
    renderList()
    await submitVendor()
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const [message, options] = vi.mocked(toast.success).mock.calls[0] as [string, { action: { label: string; onClick: () => void }; cancel: { label: string; onClick: () => void } }]
    expect(message).toBe(copy.dialog.created)
    expect(options.action.label).toBe(deCommon.actions.open)
    expect(options.cancel.label).toBe(copy.dialog.orderForCreated)

    act(() => options.cancel.onClick())
    expect(screen.getByTestId('location')).toHaveTextContent('/purchase-orders/new?vendorId=vendor-9')
    act(() => options.action.onClick())
    expect(screen.getByTestId('location')).toHaveTextContent('/vendors/vendor-9')
  })

  it('offers only Open on the created toast without purchase-order permission (AUT-1851)', async () => {
    withoutPurchaseOrder = true
    post = http(201, { id: 'vendor-9' })
    renderList()
    await submitVendor()
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { label: string }; cancel?: unknown }]
    expect(options.action.label).toBe(deCommon.actions.open)
    expect(options.cancel).toBeUndefined()
  })

  it('AUT-1826: loads no brands for ACCOUNTING (no brand.read) and offers the create button', async () => {
    asAccounting = true
    vendors = [{ id: 'vendor-1', name: 'Nordteile', email: 'nord@example.test', account_number: 'K1', supportedBrands: [], createdAt: '2026-11-08T00:00:00.000Z', updatedAt: '2026-11-08T00:00:00.000Z' }]
    renderList()
    expect(await screen.findByText('Nordteile')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.list.create })).toBeInTheDocument()
    expect(vi.mocked(fetchWithAuth).mock.calls.some(([url]) => String(url).startsWith('/api/brands'))).toBe(false)
  })

  it('creates a vendor with the name only and sends no email or creditor number', async () => {
    post = http(201, { id: 'vendor-2' })
    renderList()
    fireEvent.click(await screen.findByRole('button', { name: copy.list.create }))
    fireEvent.change(await screen.findByLabelText(deFinance.columns.name), { target: { value: 'Händler ums Eck' } })
    await act(() => {
      screen.getByRole('button', { name: copy.dialog.saveVendor }).click()
    })
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ name: 'Händler ums Eck', email: null, accountNumber: null })
  })

  it('keeps the shell on 403 and shows the permission text without the server body', async () => {
    post = http(403, { message: 'Geheim' })
    renderList()
    await submitVendor()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(errorsDe.codes.HTTP_403)
    expect(alert).not.toHaveTextContent('Geheim')
    expect(screen.getByText('Nordteile')).toBeInTheDocument()
    expect(screen.queryByText('K-88')).not.toBeInTheDocument()
    expect(posts).toHaveLength(1)
  })

  // AUT-2701: "Bearbeiten" after any refusal, with the entries back in the dialog and no second create.
  it('AUT-2701: reopens the dialog with all entries after a 500 and does not create again on its own', async () => {
    post = http(500, {})
    renderList()
    await submitVendor()

    fireEvent.click(await screen.findByRole('button', { name: deCommon.dataTable.loading.edit }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(deFinance.columns.name)).toHaveValue('Nordteile')
    expect(within(dialog).getByLabelText(deFinance.columns.email)).toHaveValue('nord@example.test')
    expect(within(dialog).getByLabelText(copy.dialog.accountNumber)).toHaveValue('K-88')
    expect(within(dialog).getByTestId('vendor-create-refused')).toHaveTextContent(copy.dialog.createFailed)
    expect(screen.queryByText(copy.dialog.createFailed, { selector: 'span' })).not.toBeInTheDocument()
    expect(posts).toHaveLength(1)
  })

  it('shows the pending vendor while the first list load is still unresolved', async () => {
    vi.useFakeTimers()
    try {
      let releaseList!: (value: Response) => void
      listGate = { promise: new Promise((done) => { releaseList = done }), resolve: (value) => releaseList(value) }
      post = new Promise(() => {})
      renderList()
      fireEvent.click(screen.getByRole('button', { name: copy.list.create }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.change(screen.getByLabelText(deFinance.columns.name), { target: { value: 'Nordteile' } })
      fireEvent.change(screen.getByLabelText(deFinance.columns.email), { target: { value: 'nord@example.test' } })
      fireEvent.change(screen.getByLabelText(copy.dialog.accountNumber), { target: { value: 'K-88' } })
      await act(async () => { await vi.advanceTimersByTimeAsync(INTERACTION_LOADING_TIMINGS.skeletonDelayMs) })
      expect(activatedSkeleton()).not.toBeNull()

      fireEvent.click(screen.getByRole('button', { name: copy.dialog.saveVendor }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })

      expect(screen.getByText('Nordteile')).toBeInTheDocument()
      expect(activatedSkeleton()).toBeNull()
      expect(posts).toHaveLength(1)
      releaseList(http(200, { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends one create when the save button is clicked twice', async () => {
    post = new Promise(() => {})
    renderList()
    await submitVendor(2)
    await pastSkeleton()
    expect(posts).toHaveLength(1)
    expect(screen.getAllByText('Nordteile')).toHaveLength(1)
  })

  it('opens VendorDialog when ?action=vendor.create is present', async () => {
    renderList(`${OFFSET_LIST}&action=vendor.create`)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})
