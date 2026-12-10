import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import type { Invoice } from '@/api/types'
import InvoiceListPage from '@/pages/sales/InvoiceListPage'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { SaveCurrentViewButton } from './SaveCurrentViewButton'
import { SavedViewRenameHost } from './SavedViewRenameHost'
import { SavedViewsMenu } from './SavedViewsMenu'

vi.mock('@/pages/sales/InvoiceBacklogPanel', () => ({ InvoiceBacklogPanel: () => null }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))

const TRIGGER_NAME = 'Als Seitenleisten-Ansicht für Customers speichern'
const TOOLTIP = 'Speichert diese Ansicht als Shortcut in den Favoriten'

type ServerView = {
  id: string
  listPath: string
  name: string
  href: string
  visibility: 'PERSONAL' | 'TENANT'
  ownerUserId: string
  version: number
  createdAt: string
  updatedAt: string
}

let viewsByScope: Record<string, ServerView[]> = {}
const scopeKey = (userKey: string, tenantId: string | null) => `${userKey}:${tenantId ?? 'none'}`

const okJson = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response

function installSavedViewApiMock(userKey = 'test-user', tenantId: string | null = 'tenant-a') {
  const key = scopeKey(userKey, tenantId)
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.startsWith('/api/saved-views') && (!init?.method || init.method === 'GET')) {
      return okJson({ data: viewsByScope[key] ?? [] })
    }
    if (url === '/api/saved-views' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}')) as {
        listPath: string
        name: string
        href: string
        visibility?: 'PERSONAL' | 'TENANT'
      }
      const created: ServerView = {
        id: `view-${(viewsByScope[key]?.length ?? 0) + 1}`,
        listPath: body.listPath,
        name: body.name,
        href: body.href,
        visibility: body.visibility ?? 'PERSONAL',
        ownerUserId: userKey,
        version: 1,
        createdAt: '2026-11-01T08:00:00.000Z',
        updatedAt: '2026-11-01T08:00:00.000Z',
      }
      viewsByScope[key] = [created, ...(viewsByScope[key] ?? [])]
      return okJson(created, 201)
    }
    if (url.startsWith('/api/saved-views/') && init?.method === 'PATCH') {
      const id = url.split('/')[3].split('?')[0]
      const body = JSON.parse(String(init.body ?? '{}')) as { name?: string }
      viewsByScope[key] = (viewsByScope[key] ?? []).map((v) =>
        v.id === id ? { ...v, name: body.name ?? v.name, version: v.version + 1 } : v,
      )
      return okJson(viewsByScope[key].find((v) => v.id === id))
    }
    if (url.startsWith('/api/saved-views/') && init?.method === 'DELETE') {
      const id = url.split('/')[3].split('?')[0]
      viewsByScope[key] = (viewsByScope[key] ?? []).filter((v) => v.id !== id)
      return okJson(undefined, 204)
    }
    throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url}`)
  })
}

function renderSaveButton() {
  installSavedViewApiMock('test-user', 'tenant-a')
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/customers?search=klaus']}>
        <SavedViewsProvider userKey="test-user" tenantId="tenant-a">
          <SaveCurrentViewButton title="Customers" />
        </SavedViewsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  viewsByScope = {}
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.clearAllMocks()
})

describe('SaveCurrentViewButton', () => {
  it('names the trigger with the sidebar-view label and no longer with "Save View"', () => {
    renderSaveButton()

    expect(screen.getByRole('button', { name: TRIGGER_NAME })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save view/i })).not.toBeInTheDocument()
  })

  it('shows its one-line tooltip when the trigger receives keyboard focus', async () => {
    renderSaveButton()

    act(() => screen.getByRole('button', { name: TRIGGER_NAME }).focus())

    expect(await screen.findByRole('tooltip')).toHaveTextContent(TOOLTIP)
  })

  it('shows its one-line tooltip on hover', async () => {
    renderSaveButton()

    fireEvent.pointerMove(screen.getByRole('button', { name: TRIGGER_NAME }))

    expect(await screen.findByRole('tooltip')).toHaveTextContent(TOOLTIP)
  })

  it('dismisses the tooltip when Escape is pressed', async () => {
    renderSaveButton()
    const trigger = screen.getByRole('button', { name: TRIGGER_NAME })
    act(() => trigger.focus())
    await screen.findByRole('tooltip')

    fireEvent.keyDown(trigger, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })

  it('opens the renamed dialog and saves the view to Favorites', async () => {
    renderSaveButton()

    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Als Seitenleisten-Ansicht speichern' })).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(viewsByScope[scopeKey('test-user', 'tenant-a')]).toEqual([
        expect.objectContaining({ name: 'Customers Ansicht', href: '/customers?search=klaus' }),
      ])
    })
    expect(window.localStorage.length).toBe(0)
  })
})

const WORK_ORDERS_URL =
  '/workshop/orders?filter_status=IN_PROGRESS&search=Gruber&sortField=orderNo&sortDirection=desc&page=3'
const MENU_NAME = 'Gespeicherte Ansichten für Arbeitsaufträge'

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>
}

function toolbar(options: { userKey?: string; tenantId?: string | null; initial?: string } = {}) {
  const { userKey = 'test-user', tenantId = 'tenant-a', initial = WORK_ORDERS_URL } = options
  installSavedViewApiMock(userKey, tenantId)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initial]}>
        <SavedViewsProvider userKey={userKey} tenantId={tenantId}>
          <SaveCurrentViewButton title="Arbeitsaufträge" />
          <SavedViewsMenu title="Arbeitsaufträge" />
          <SavedViewRenameHost />
          <EntityActionConfirmHost />
          <LocationProbe />
        </SavedViewsProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function seedViews(userKey: string, tenantId: string, views: Array<{ id: string; name: string; href: string }>) {
  viewsByScope[scopeKey(userKey, tenantId)] = views.map((view) => ({
    ...view,
    listPath: view.href.split('?')[0],
    visibility: 'PERSONAL',
    ownerUserId: userKey,
    version: 1,
    createdAt: '2026-11-01T08:00:00.000Z',
    updatedAt: '2026-11-01T08:00:00.000Z',
  }))
}

async function openMenu() {
  const trigger = await screen.findByRole('button', { name: MENU_NAME })
  fireEvent.click(trigger)
  return screen.findByRole('dialog', { name: /Ansichten/ })
}

describe('SaveCurrentViewButton without filters', () => {
  it.each(['', '?peek=order-1', '?action=create', '?peek=order-1&page=2'])(
    'saves a default view from %s without retaining transient state',
    async (search) => {
      render(toolbar({ initial: `/workshop/orders${search}` }))

      fireEvent.click(screen.getByRole('button', { name: /speichern/ }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).queryByText(/Geben Sie dieser Ansicht einen Namen/)).not.toBeInTheDocument()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))

      await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith('/api/saved-views', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          listPath: '/workshop/orders',
          name: 'Arbeitsaufträge Ansicht',
          href: '/workshop/orders',
          visibility: 'PERSONAL',
        }),
      })))
      expect(within(await openMenu()).getByRole('button', { name: 'Arbeitsaufträge Ansicht' })).toBeInTheDocument()
    },
  )
})

describe('saved views for work orders and invoices (AUT-880)', () => {
  it('WHEN the user saves the current work-order filters THEN the view appears in the view menu', async () => {
    render(toolbar())

    fireEvent.click(screen.getByRole('button', { name: 'Als Seitenleisten-Ansicht für Arbeitsaufträge speichern' }))
    const saveDialog = await screen.findByRole('dialog')
    fireEvent.change(within(saveDialog).getByLabelText('Name'), { target: { value: 'Gruber in Arbeit' } })
    fireEvent.click(within(saveDialog).getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    const menu = await openMenu()
    expect(within(menu).getByRole('button', { name: 'Gruber in Arbeit' })).toBeInTheDocument()
    // Filter, search and sort are kept; the page number is not (a saved view starts on page 1).
    expect(viewsByScope[scopeKey('test-user', 'tenant-a')] ?? []).toEqual([
      expect.objectContaining({
        name: 'Gruber in Arbeit',
        href: '/workshop/orders?filter_status=IN_PROGRESS&search=Gruber&sortDirection=desc&sortField=orderNo',
      }),
    ])
  })

  it('lists only the views of the list that is open', async () => {
    seedViews('test-user', 'tenant-a', [
      { id: 'v1', name: 'Gruber in Arbeit', href: '/workshop/orders?search=Gruber' },
      { id: 'v2', name: 'Offene Rechnungen', href: '/sales/invoices?filter_status=OPEN' },
    ])
    render(toolbar())

    const menu = await openMenu()

    expect(within(menu).getByRole('button', { name: 'Gruber in Arbeit' })).toBeInTheDocument()
    expect(within(menu).queryByRole('button', { name: 'Offene Rechnungen' })).not.toBeInTheDocument()
  })

  it('renames a view from the menu and keeps its filters', async () => {
    seedViews('test-user', 'tenant-a', [{ id: 'v1', name: 'Gruber in Arbeit', href: '/workshop/orders?search=Gruber' }])
    render(toolbar())

    const menu = await openMenu()
    fireEvent.click(within(menu).getByRole('button', { name: 'Ansicht Gruber in Arbeit umbenennen' }))
    const renameDialog = await screen.findByRole('dialog', { name: 'Ansicht umbenennen' })
    fireEvent.change(within(renameDialog).getByLabelText('Name'), { target: { value: 'Gruber heute' } })
    fireEvent.click(within(renameDialog).getByRole('button', { name: 'Speichern' }))

    await waitFor(() =>
      expect(viewsByScope[scopeKey('test-user', 'tenant-a')] ?? []).toEqual([
        expect.objectContaining({ id: 'v1', name: 'Gruber heute', href: '/workshop/orders?search=Gruber' }),
      ]),
    )
    const reopened = await openMenu()
    expect(within(reopened).getByRole('button', { name: 'Gruber heute' })).toBeInTheDocument()
    expect(within(reopened).queryByRole('button', { name: 'Gruber in Arbeit' })).not.toBeInTheDocument()
  })

  it('rejects a rename onto the name of another view of the same list', async () => {
    seedViews('test-user', 'tenant-a', [
      { id: 'v1', name: 'Gruber', href: '/workshop/orders?search=Gruber' },
      { id: 'v2', name: 'Huber', href: '/workshop/orders?search=Huber' },
    ])
    render(toolbar())

    const menu = await openMenu()
    fireEvent.click(within(menu).getByRole('button', { name: 'Ansicht Huber umbenennen' }))
    const renameDialog = await screen.findByRole('dialog', { name: 'Ansicht umbenennen' })
    fireEvent.change(within(renameDialog).getByLabelText('Name'), { target: { value: 'gruber' } })
    fireEvent.click(within(renameDialog).getByRole('button', { name: 'Speichern' }))

    expect(await screen.findByText('Eine Ansicht mit diesem Namen gibt es hier schon.')).toBeInTheDocument()
    const stored = viewsByScope[scopeKey('test-user', 'tenant-a')] ?? []
    expect(stored.map((view) => view.name)).toEqual(['Gruber', 'Huber'])
  })

  it('removes a view from the menu and from storage', async () => {
    seedViews('test-user', 'tenant-a', [
      { id: 'v1', name: 'Gruber in Arbeit', href: '/workshop/orders?search=Gruber' },
      { id: 'v2', name: 'Huber', href: '/workshop/orders?search=Huber' },
    ])
    render(toolbar())

    const menu = await openMenu()
    fireEvent.click(within(menu).getByRole('button', { name: 'Ansicht Gruber in Arbeit entfernen' }))
    // Same confirmation as every destructive registry action.
    const confirm = await screen.findByRole('alertdialog')
    expect(confirm).toHaveTextContent('Die Ansicht „Gruber in Arbeit“ wird entfernt.')
    expect(viewsByScope[scopeKey('test-user', 'tenant-a')] ?? []).toHaveLength(2)
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ansicht entfernen' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    // The confirmation takes the focus, which closes the menu; the view is gone when it is opened again.
    const reopened = await openMenu()
    expect(within(reopened).queryByRole('button', { name: 'Gruber in Arbeit' })).not.toBeInTheDocument()
    expect(within(reopened).getByRole('button', { name: 'Huber' })).toBeInTheDocument()
    expect(viewsByScope[scopeKey('test-user', 'tenant-a')] ?? []).toEqual([
      expect.objectContaining({ id: 'v2' }),
    ])
  })

  it("shows another user's views to nobody but that user", async () => {
    seedViews('user-a', 'tenant-a', [{ id: 'v1', name: 'Nur für A', href: '/workshop/orders?search=A' }])
    render(toolbar({ userKey: 'user-b' }))

    // The menu has nothing to list for user B, so it stays out of the toolbar instead of opening empty.
    expect(screen.queryByRole('button', { name: MENU_NAME })).not.toBeInTheDocument()
    expect(viewsByScope[scopeKey('user-b', 'tenant-a')] ?? []).toEqual([])
  })

  it('WHEN the tenant is switched THEN the views of the previous tenant are not shown', async () => {
    seedViews('test-user', 'tenant-a', [{ id: 'v1', name: 'Gruber in Arbeit', href: '/workshop/orders?search=Gruber' }])
    seedViews('test-user', 'tenant-b', [{ id: 'v2', name: 'Huber in Arbeit', href: '/workshop/orders?search=Huber' }])
    const { rerender } = render(toolbar({ tenantId: 'tenant-a' }))
    expect(within(await openMenu()).getByRole('button', { name: 'Gruber in Arbeit' })).toBeInTheDocument()

    // The menu is still open while the tenant switches.
    rerender(toolbar({ tenantId: 'tenant-b' }))

    // Read in the same commit as the switch: no frame may still show tenant A's view.
    expect(screen.queryByText('Gruber in Arbeit')).not.toBeInTheDocument()
    const menu = await openMenu()
    expect(within(menu).getByRole('button', { name: 'Huber in Arbeit' })).toBeInTheDocument()
    expect(within(menu).queryByRole('button', { name: 'Gruber in Arbeit' })).not.toBeInTheDocument()
    // Tenant A's views are still stored for A, untouched by the switch.
    expect((viewsByScope[scopeKey('test-user', 'tenant-a')] ?? []).map((v) => v.name)).toContain('Gruber in Arbeit')
  })

  it('opens a view of the same list in place, without remounting the toolbar', async () => {
    seedViews('test-user', 'tenant-a', [{ id: 'v1', name: 'Huber', href: '/workshop/orders?search=Huber&sortField=orderNo&sortDirection=asc' }])
    render(toolbar())
    const trigger = await screen.findByRole('button', { name: MENU_NAME })

    fireEvent.click(within(await openMenu()).getByRole('button', { name: 'Huber' }))

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/workshop/orders?search=Huber&sortField=orderNo&sortDirection=asc',
      ),
    )
    expect(screen.getByRole('button', { name: MENU_NAME })).toBe(trigger)
  })
})

describe('saved invoice views (AUT-880)', () => {
  const customer = (last: string) => ({ id: `c-${last}`, type: 'PRIVATE' as const, first_name: 'Ada', last_name: last })
  const invoice = (id: string, number: string, last: string, date: string): Invoice =>
    ({
      id,
      status: 'FINALIZED',
      customer_id: `c-${last}`,
      customer: customer(last),
      date,
      due_date: date,
      total_net: '100.00',
      total_tax: '19.00',
      total_gross: '119.00',
      items: [],
      invoice_number: number,
    }) as Invoice

  // jsdom has no layout; the default invoice route is an infinite (virtualized) list.
  let restoreLayout: () => void
  const jsonResponse = (body: unknown): Response => ({ ok: true, json: async () => body }) as Response
  const invoices = [
    invoice('i1', 'RE-2026-0001', 'Lovelace', '2026-01-01T00:00:00.000Z'),
    invoice('i2', 'RE-2026-0002', 'Lovelace', '2026-02-01T00:00:00.000Z'),
    invoice('i3', 'RE-2026-0003', 'Turing', '2026-03-01T00:00:00.000Z'),
  ]

  beforeEach(() => {
    restoreLayout = mockListLayout()
    // The API of this test answers a cursor request with the rows that match its search, in the requested date order.
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      if (String(url).startsWith('/api/saved-views')) {
        return jsonResponse({ data: viewsByScope[scopeKey('test-user', 'tenant-a')] ?? [] })
      }
      const params = new URL(String(url), 'http://acp.test').searchParams
      if (String(url).includes('capped-count')) return jsonResponse({ count: invoices.length, isCapped: false })
      const search = params.get('search')?.toLowerCase()
      const rows = invoices.filter((row) => !search || row.customer.last_name.toLowerCase().includes(search))
      const direction = params.get('sortDirection') === 'asc' ? 1 : -1
      rows.sort((left, right) => left.date.localeCompare(right.date) * direction)
      return jsonResponse({ data: rows, meta: { nextCursor: null, hasNextPage: false, limit: 50 } })
    })
  })

  afterEach(() => restoreLayout())
  afterAll(settleVirtualizerTimers)

  const cursorRequests = () =>
    vi
      .mocked(fetchWithAuth)
      .mock.calls.map((call) => new URL(String(call[0]), 'http://acp.test'))
      .filter((url) => url.pathname === '/api/sales/invoices' && url.searchParams.get('pagination') === 'cursor')

  const rowNumbers = () =>
    Array.from(document.querySelectorAll('[data-table-row="true"]')).map((row) => /RE-2026-\d{4}/.exec(row.textContent ?? '')?.[0])

  // Scenario 4 (LF 6a): a saved view on the migrated list sends its search and sort to the cursor API.
  it('WHEN the user opens a saved invoice view THEN its search and sort apply to the infinite list', async () => {
    seedViews('test-user', 'tenant-a', [
      { id: 'v1', name: 'Lovelace aufsteigend', href: '/sales/invoices?search=Lovelace&sortField=date&sortDirection=asc' },
    ])
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales/invoices']}>
          <SavedViewsProvider userKey="test-user" tenantId="tenant-a">
            <InvoiceListPage />
            <LocationProbe />
          </SavedViewsProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    // The default view: every invoice, newest first, loaded as the first cursor block.
    await waitFor(() => expect(rowNumbers()).toEqual(['RE-2026-0003', 'RE-2026-0002', 'RE-2026-0001']))
    expect(Object.fromEntries(cursorRequests()[0].searchParams)).toEqual({
      pagination: 'cursor',
      limit: '50',
      sortField: 'date',
      sortDirection: 'desc',
    })
    const searchInput = screen.getByPlaceholderText('Nr., Kunde, Kennz., Auftr., Betrag')

    fireEvent.click(screen.getByRole('button', { name: 'Gespeicherte Ansichten für Rechnungen' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: /Ansichten/ })).getByRole('button', { name: 'Lovelace aufsteigend' }))

    await waitFor(() => expect(rowNumbers()).toEqual(['RE-2026-0001', 'RE-2026-0002']))
    expect(Object.fromEntries(cursorRequests().at(-1)!.searchParams)).toEqual({
      pagination: 'cursor',
      limit: '50',
      search: 'Lovelace',
      sortField: 'date',
      sortDirection: 'asc',
    })
    expect(screen.getByPlaceholderText('Nr., Kunde, Kennz., Auftr., Betrag')).toHaveValue('Lovelace')
    // The list stayed mounted while the view opened: it is the same search input, not a remounted one.
    expect(screen.getByPlaceholderText('Nr., Kunde, Kennz., Auftr., Betrag')).toBe(searchInput)
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/sales/invoices?search=Lovelace&sortField=date&sortDirection=asc'),
    )
  })
})
