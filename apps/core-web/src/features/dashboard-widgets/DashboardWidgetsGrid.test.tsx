import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NO_ACCESS, toAccess, type Access } from '@/access/access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { defaultWidgetsForAccess } from './default-widget-templates'
import { dashboardWidgetKeys } from './dashboard-widget-keys'
import { DashboardWidgetsGrid } from './DashboardWidgetsGrid'
import { dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
  fetchCursorPageWithCount: vi.fn(),
  fetchCursorListCount: vi.fn(),
  scope: { ready: true, quarantined: false, blocking: false, refreshRequired: false, digest: 'digest-a' as string | undefined },
  retryScopeHandshake: vi.fn(),
  widgets: [] as DashboardWidget[],
  store: {} as { isLoading?: boolean, isError?: boolean, reload?: () => void },
  access: null as unknown as Access,
  addWidget: vi.fn(),
  sessionPending: false,
  capabilities: { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true } as { nova: boolean, pickerl57a: boolean, kaufvertragAt: boolean, willhabenExport: boolean } | null,
}))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/api/auth-session')>(),
  useAuthSession: () => (mocks.sessionPending
    ? { data: undefined, isPending: true }
    : { data: { effectiveCapabilities: mocks.capabilities }, isPending: false }),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))
// AUT-2866: the site scope note is covered by SiteScopeNote.test.tsx.
vi.mock('@/features/site-scope/SiteScopeNote', () => ({ SiteScopeNote: () => null, ListSiteScopeNote: () => null }))
vi.mock('@/api/cursor-list', () => ({ fetchCursorPageWithCount: mocks.fetchCursorPageWithCount }))
vi.mock('@/api/cursor-list-fetch', () => ({ fetchCursorListCount: mocks.fetchCursorListCount }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextReady: () => mocks.scope.ready,
  useScopeContextQuarantined: () => mocks.scope.quarantined,
  useScopeContextDigest: () => mocks.scope.digest,
  useScopeHandshakeBlocking: () => mocks.scope.blocking,
  useScopeExplicitRefreshRequired: () => mocks.scope.refreshRequired,
}))
vi.mock('@/auth/scope-context-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/auth/scope-context-client')>()),
  retryScopeHandshake: mocks.retryScopeHandshake,
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access }))
vi.mock('./DashboardWidgetsProvider', () => ({
  useDashboardWidgets: () => ({
    widgets: mocks.widgets,
    removeWidget: vi.fn(),
    restoreWidget: vi.fn(),
    addWidget: mocks.addWidget,
    storageKey: 'acp:dashboard-widgets:test',
    ...mocks.store,
  }),
}))

function widget(id: string, href: string, overrides: Partial<DashboardWidget> = {}): DashboardWidget {
  return {
    id,
    name: `Widget ${id}`,
    sourceKey: 'vehicles',
    sourceLabel: 'Vehicles',
    href,
    displayType: 'metric',
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  }
}

const VEHICLES = [
  { id: 'v1', make: 'BMW', model: 'X1', plate: 'W-1' },
  { id: 'v2', make: 'Audi', model: 'A4', plate: 'W-2' },
]

function renderGrid(entry = '/dashboard') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <DashboardWidgetsGrid sourcesByKey={dashboardWidgetSourcesByKey} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return queryClient
}

function renderGridWithRerender() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // A new element per render: the mocked scope hooks are only read again when the tree re-renders.
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DashboardWidgetsGrid sourcesByKey={dashboardWidgetSourcesByKey} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender } = render(tree())
  return { rerender: () => rerender(tree()) }
}

function requestedUrls() {
  return mocks.fetchWithAuth.mock.calls.map(([url]) => url as string)
}

beforeEach(() => {
  mocks.store = {}
  mocks.scope = { ready: true, quarantined: false, blocking: false, refreshRequired: false, digest: 'digest-a' }
  mocks.fetchCursorPageWithCount.mockResolvedValue({ rows: [{ id: 'i1', invoice_number: 'RE-1', status: 'ISSUED' }], count: 1 })
  mocks.access = NO_ACCESS
  mocks.addWidget.mockReset()
  mocks.sessionPending = false
  window.localStorage.clear()
  window.localStorage.setItem(MARKER, '1')
  mocks.capabilities = { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true }
  mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ data: VEHICLES })))
})

afterEach(() => {
  cleanup()
  mocks.fetchWithAuth.mockReset()
  mocks.fetchCursorPageWithCount.mockReset()
  mocks.fetchCursorListCount.mockReset()
})

describe('DashboardWidgetsGrid data fetching (AUT-776)', () => {
  it.each([false, null])('hides the Pickerl widget and sends no request when capability is %s', (enabled) => {
    mocks.capabilities = enabled === null ? null : { nova: true, pickerl57a: enabled, kaufvertragAt: true, willhabenExport: true }
    mocks.widgets = [widget('pickerl', '/vehicles/pickerl-due', { sourceKey: 'pickerl-due' })]

    renderGrid()

    expect(screen.queryByText('Widget pickerl')).not.toBeInTheDocument()
    expect(requestedUrls()).toEqual([])
  })

  it('shows the empty state with the hidden count when only Pickerl widgets exist and the capability is off', () => {
    mocks.capabilities = { nova: true, pickerl57a: false, kaufvertragAt: true, willhabenExport: true }
    mocks.widgets = [widget('pickerl', '/vehicles/pickerl-due', { sourceKey: 'pickerl-due' })]

    renderGrid()

    expect(screen.getByText('Noch keine Widgets vorhanden.')).toBeInTheDocument()
    expect(screen.getByTestId('widgets-hidden-note')).toHaveTextContent('1 Widget ist ausgeblendet, weil das Pickerl-Modul nicht aktiv ist.')
    expect(requestedUrls()).toEqual([])
  })

  it('shows loading and no module note while the session is pending', () => {
    mocks.sessionPending = true
    mocks.widgets = [widget('pickerl', '/vehicles/pickerl-due', { sourceKey: 'pickerl-due' })]

    renderGrid()

    expect(screen.getByText('Widgets werden geladen…')).toBeInTheDocument()
    expect(screen.queryByText('Noch keine Widgets vorhanden.')).not.toBeInTheDocument()
    expect(screen.queryByTestId('widgets-hidden-note')).not.toBeInTheDocument()
  })

  it('states no hidden reason when the session failed and capabilities are unknown', () => {
    mocks.capabilities = null
    mocks.widgets = [widget('pickerl', '/vehicles/pickerl-due', { sourceKey: 'pickerl-due' })]

    renderGrid()

    expect(screen.queryByTestId('widgets-hidden-note')).not.toBeInTheDocument()
  })

  it('names the hidden count next to visible widgets', async () => {
    mocks.capabilities = { nova: true, pickerl57a: false, kaufvertragAt: true, willhabenExport: true }
    mocks.widgets = [
      widget('a', '/vehicles'),
      widget('p1', '/vehicles/pickerl-due', { sourceKey: 'pickerl-due' }),
      widget('p2', '/vehicles/pickerl-due', { sourceKey: 'pickerl-due' }),
    ]

    renderGrid()

    await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument())
    expect(screen.getByTestId('widgets-hidden-note')).toHaveTextContent('2 Widgets sind ausgeblendet, weil das Pickerl-Modul nicht aktiv ist.')
    expect(screen.queryByText('Noch keine Widgets vorhanden.')).not.toBeInTheDocument()
  })

  it('shows no hidden note when nothing is hidden', async () => {
    mocks.widgets = [widget('a', '/vehicles')]

    renderGrid()

    await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument())
    expect(screen.queryByTestId('widgets-hidden-note')).not.toBeInTheDocument()
  })

  it('makes one request for widgets that need the same API URL', async () => {
    mocks.widgets = ['a', 'b', 'c', 'd', 'e'].map((id) => widget(id, '/vehicles'))

    renderGrid()

    await waitFor(() => expect(screen.getAllByText('2')).toHaveLength(5))
    expect(requestedUrls()).toEqual([expect.stringContaining('/api/vehicles?')])
  })

  it('makes one request per distinct API URL', async () => {
    mocks.widgets = [
      widget('a', '/vehicles'),
      widget('b', '/vehicles'),
      widget('c', '/vehicles?filter_make=BMW'),
      widget('d', '/vehicles?filter_make=BMW'),
      widget('e', '/customers', { sourceKey: 'customers' }),
    ]

    renderGrid()

    await waitFor(() => expect(mocks.fetchWithAuth).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(screen.queryByText('Widget wird geladen…')).not.toBeInTheDocument())
    expect(new Set(requestedUrls()).size).toBe(3)
  })

  it('applies each widget\'s own filters to the shared rows', async () => {
    mocks.widgets = [widget('all', '/vehicles'), widget('bmw', '/vehicles?filter_make=bmw')]
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ data: VEHICLES })))

    renderGrid()

    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it.each([
    ['metric', { displayType: 'metric' as const }, () => expect(screen.getByText('3')).toBeInTheDocument()],
    [
      'list',
      { displayType: 'list' as const },
      () => {
        for (const plate of ['W-1', 'W-2', 'W-3']) expect(screen.getAllByText(`Volkswagen · Golf · ${plate}`).length).toBeGreaterThan(0)
      },
    ],
    [
      'donut',
      { displayType: 'donut' as const, groupByField: 'make' },
      // The donut shows a chart, not the empty state.
      () => {
        expect(screen.queryByText('Keine Daten für dieses Widget.')).not.toBeInTheDocument()
        expect(screen.queryByText('Widget wird geladen…')).not.toBeInTheDocument()
        expect(screen.getAllByTestId('widget-donut-slice')).toHaveLength(1)
      },
    ],
  ])('WHEN a %s widget has the search "VW Golf" THEN the rows the server returned are all kept (AUT-2845)', async (_name, overrides, expectResult) => {
    mocks.widgets = [widget('vw', '/vehicles?search=VW%20Golf', overrides)]
    const golfs = [1, 2, 3].map((index) => ({ id: `g${index}`, make: 'Volkswagen', model: 'Golf', plate: `W-${index}`, year: 2020 }))
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ data: golfs, meta: { total: 3 } })))

    renderGrid()

    await waitFor(() => { expectResult() })
    expect(requestedUrls()[0]).toContain('search=VW+Golf')
  })

  it('keeps the source key as a cache prefix so realtime invalidation still reaches the widgets', async () => {
    mocks.widgets = [widget('a', '/vehicles')]

    const queryClient = renderGrid()

    await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument())
    const keys = queryClient.getQueryCache().findAll({ queryKey: dashboardWidgetKeys.source('vehicles') })
    expect(keys).toHaveLength(1)
    expect(keys[0].queryKey.slice(0, 2)).toEqual(['dashboard-widget-data', 'vehicles'])
  })
})

describe('DashboardWidgetsGrid totals beyond the fetched page (AUT-807)', () => {
  const manyVehicles = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `v${index}`,
      make: index % 3 === 0 ? 'BMW' : 'Audi',
      model: 'M',
      plate: `W-${index}`,
      year: 2000 + (index % 20),
    }))

  function respondWithPage(rows: unknown[], total: number) {
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ data: rows, meta: { total } })))
  }

  it('counts the 75 matching vehicles although only the first 50 were fetched', async () => {
    mocks.widgets = [widget('count', '/vehicles')]
    respondWithPage(manyVehicles(50), 75)

    renderGrid()

    await waitFor(() => expect(screen.getByText('75')).toBeInTheDocument())
    expect(screen.queryByTestId('widget-partial-hint')).not.toBeInTheDocument()
  })

  it('does not show the server total as exact for a widget with a filter that every fetched row matches', async () => {
    mocks.widgets = [widget('audi', '/vehicles?filter_model=M')]
    respondWithPage(manyVehicles(50), 75)

    renderGrid()

    await waitFor(() => expect(screen.getByText('50+')).toBeInTheDocument())
    expect(screen.getByTestId('widget-partial-hint')).toHaveTextContent('Erste 50 von 75')
  })

  it('marks a count as a lower bound when its own filter narrows a truncated page', async () => {
    mocks.widgets = [widget('bmw', '/vehicles?filter_make=bmw')]
    respondWithPage(manyVehicles(50), 75)

    renderGrid()

    await waitFor(() => expect(screen.getByText('17+')).toBeInTheDocument())
    expect(screen.getByTestId('widget-partial-hint')).toHaveTextContent('Erste 50 von 75')
  })

  it('shows the exact server total for a workshop order status the API applies itself (AUT-2034)', async () => {
    const orders = Array.from({ length: 100 }, (_, index) => ({ id: `o${index}`, order_number: `WO-${index}`, status: 'IN_PROGRESS' }))
    mocks.widgets = [widget('open', '/workshop/orders?filter_status=IN_PROGRESS', { sourceKey: 'workshop-orders' })]
    respondWithPage(orders, 125)

    renderGrid()

    await waitFor(() => expect(screen.getByText('125')).toBeInTheDocument())
    expect(requestedUrls()[0]).toContain('statuses=IN_PROGRESS')
    expect(screen.queryByTestId('widget-partial-hint')).not.toBeInTheDocument()
  })

  it('WHEN a customers widget carries filter_restricted THEN the API counts it and the widget shows that count (AUT-2844)', async () => {
    mocks.widgets = [widget('restricted', '/customers?filter_restricted=true', { sourceKey: 'customers' })]
    respondWithPage([{ id: 'c1', type: 'PRIVATE', last_name: 'A' }], 1)

    renderGrid()

    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())
    expect(requestedUrls()[0]).toContain('restricted=true')
    expect(screen.queryByTestId('widget-unsupported-filter')).not.toBeInTheDocument()
  })

  it('does not claim "no data" when the first page has no match but more entries exist', async () => {
    mocks.widgets = [widget('none', '/vehicles?filter_make=zzz')]
    respondWithPage(manyVehicles(50), 75)

    renderGrid()

    await waitFor(() => expect(screen.getByTestId('widget-partial-empty')).toHaveTextContent('Keine Treffer in den ersten 50 von 75'))
    expect(screen.queryByText('Keine Daten für dieses Widget.')).not.toBeInTheDocument()
  })

  it('WHEN a count metric has 0 matches THEN it shows "0" with the source name as label, not "no data" (AUT-2239)', async () => {
    mocks.widgets = [widget('zero', '/vehicles')]
    respondWithPage([], 0)

    renderGrid()

    await waitFor(() => expect(screen.getByText('0')).toBeInTheDocument())
    expect(screen.getByText('Fahrzeuge')).toBeInTheDocument()
    expect(screen.getAllByTitle('Liste öffnen').length).toBeGreaterThan(0)
    expect(document.body.textContent ?? '').not.toMatch(/Positionen|gespeicherte/i)
    expect(screen.queryByText('Keine Daten für dieses Widget.')).not.toBeInTheDocument()
  })

  it('WHEN a currency sum metric has 0 matches THEN it shows the zero amount in currency format (AUT-2239)', async () => {
    mocks.widgets = [
      widget('zero-sum', '/inventory', { sourceKey: 'inventory', metricCalculation: 'sum', metricField: 'price' }),
    ]
    respondWithPage([], 0)

    renderGrid()

    await waitFor(() => expect(screen.getByText(/^€\s0,00$/)).toBeInTheDocument())
    expect(screen.getByText('Summenwert')).toBeInTheDocument()
    expect(screen.queryByText('Keine Daten für dieses Widget.')).not.toBeInTheDocument()
  })

  it('WHEN a list or donut widget has 0 matches THEN it keeps the empty text (AUT-2239)', async () => {
    mocks.widgets = [
      widget('zero-list', '/vehicles', { displayType: 'list' }),
      widget('zero-donut', '/vehicles', { displayType: 'donut', groupByField: 'make' }),
    ]
    respondWithPage([], 0)

    renderGrid()

    await waitFor(() => expect(screen.getAllByText('Keine Daten für dieses Widget.')).toHaveLength(2))
  })

  it('WHEN the request fails THEN a metric shows the error with retry, never "0" (AUT-2239)', async () => {
    mocks.widgets = [widget('fail', '/vehicles')]
    mocks.fetchWithAuth.mockImplementation(async () => new Response('{}', { status: 500 }))

    renderGrid()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument())
    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })

  it('says "no data" when the whole result was fetched and nothing matches', async () => {
    mocks.widgets = [widget('none', '/vehicles?filter_make=zzz', { displayType: 'list' })]
    respondWithPage(manyVehicles(30), 30)

    renderGrid()

    await waitFor(() => expect(screen.getByText('Keine Daten für dieses Widget.')).toBeInTheDocument())
    expect(screen.queryByTestId('widget-partial-empty')).not.toBeInTheDocument()
  })

  it('sends the Pickerl search to the API as the list does and shows the server total', async () => {
    const vehicles = Array.from({ length: 50 }, (_, index) => ({ id: `p${index}`, plate: `W-${index}`, make: 'VW', model: 'Golf' }))
    mocks.widgets = [widget('pickerl', '/vehicles/pickerl-due?search=W-', { sourceKey: 'pickerl-due' })]
    respondWithPage(vehicles, 75)

    renderGrid()

    await waitFor(() => expect(screen.getByText('75')).toBeInTheDocument())
    expect(requestedUrls()[0]).toContain('search=W-')
    expect(screen.queryByTestId('widget-partial-hint')).not.toBeInTheDocument()
  })

  it('still trusts the server total for a search the API request carries', async () => {
    mocks.widgets = [widget('search', '/vehicles?search=M')]
    respondWithPage(manyVehicles(50), 75)

    renderGrid()

    await waitFor(() => expect(screen.getByText('75')).toBeInTheDocument())
    expect(requestedUrls()[0]).toContain('search=M')
    expect(screen.queryByTestId('widget-partial-hint')).not.toBeInTheDocument()
  })

  it.each([
    ['donut', { displayType: 'donut' as const, groupByField: 'make' }, 'Kein Diagramm: nur 50 von 320 geladen'],
    ['sum', { displayType: 'metric' as const, metricCalculation: 'sum' as const, metricField: 'year' }, 'Keine Summe: nur 50 von 320 geladen'],
  ])('WHEN a %s has only the first 50 of 320 rows and no server totals THEN it shows no partial result and says why (AUT-2850)', async (_kind, overrides, message) => {
    mocks.widgets = [widget('w', '/vehicles', overrides)]
    respondWithPage(manyVehicles(50), 320)

    renderGrid()

    expect(await screen.findByTestId('widget-partial-withheld')).toHaveTextContent(message)
    expect(screen.getByRole('link', { name: 'Alle anzeigen' })).toHaveAttribute('href', '/vehicles')
    expect(screen.queryByTestId('widget-donut-chart')).not.toBeInTheDocument()
    expect(screen.queryByText('101.200')).not.toBeInTheDocument()
  })

  it('shows no hint when the whole result fits the page', async () => {
    mocks.widgets = [widget('donut', '/vehicles', { displayType: 'donut', groupByField: 'make' })]
    respondWithPage(manyVehicles(30), 30)

    renderGrid()

    await waitFor(() => expect(mocks.fetchWithAuth).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('Widget wird geladen…')).not.toBeInTheDocument())
    expect(screen.queryByTestId('widget-partial-hint')).not.toBeInTheDocument()
  })
})

describe('DashboardWidgetsGrid built-in widget titles (AUT-970)', () => {
  it('shows German titles for legacy English vehicle widget names', async () => {
    mocks.widgets = [
      widget('list', '/vehicles', { name: 'Vehicles List', displayType: 'list' }),
      widget('total', '/vehicles', { name: 'Vehicles Total', displayType: 'metric', metricCalculation: 'count' }),
      widget('donut', '/vehicles', { name: 'Vehicles Donut', displayType: 'donut', groupByField: 'make' }),
    ]
    renderGrid()

    await waitFor(() => expect(screen.getByText('Zuletzt angelegte Fahrzeuge')).toBeInTheDocument())
    expect(screen.getByText('Fahrzeuge gesamt')).toBeInTheDocument()
    expect(screen.getByText('Fahrzeuge nach Marke')).toBeInTheDocument()
    expect(await screen.findByRole('application', { name: 'Fahrzeuge nach Marke' })).toBeInTheDocument()
    expect(screen.queryByText('Vehicles List')).not.toBeInTheDocument()
  })
})

describe('DashboardWidgetsGrid server-backed list (AUT-1256)', () => {
  it('WHEN the widgets are still loading THEN it says so instead of the empty state', () => {
    mocks.widgets = []
    mocks.store = { isLoading: true }

    renderGrid()

    expect(screen.getByRole('status')).toHaveTextContent('Widgets werden geladen')
    expect(screen.queryByText('Noch keine Widgets vorhanden.')).not.toBeInTheDocument()
  })

  it('WHEN the widgets cannot be loaded THEN it shows an error with a retry that reloads', () => {
    const reload = vi.fn()
    mocks.widgets = []
    mocks.store = { isError: true, reload }

    renderGrid()

    expect(screen.getByRole('alert')).toHaveTextContent('Widgets konnten nicht geladen werden.')
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('DashboardWidgetsGrid empty state', () => {
  it('renders short empty state with how-to hint behind info icon', () => {
    mocks.widgets = []
    renderGrid()

    expect(screen.getByText('Noch keine Widgets vorhanden.')).toBeInTheDocument()
    const infoBtn = screen.getByRole('button', { name: 'Hinweis zum Hinzufügen von Widgets anzeigen' })
    expect(infoBtn).toBeInTheDocument()
  })

  it('WHEN DashboardWidgetsGrid renders THEN source label is not repeated as a widget subtitle', async () => {
    mocks.widgets = [widget('list', '/vehicles', { name: 'Vehicles List', displayType: 'list' })]
    renderGrid()

    await waitFor(() => expect(screen.getByText('Zuletzt angelegte Fahrzeuge')).toBeInTheDocument())
    expect(screen.queryByText('Fahrzeuge')).not.toBeInTheDocument()
  })

  it('AUT-2449: WHEN the Fahrzeuge Gesamt widget stores an English source label THEN the DE dashboard shows the German label, never VEHICLES, and no caption repeats the title', async () => {
    mocks.widgets = [
      widget('total', '/vehicles', { name: 'Vehicles Total', sourceLabel: 'Vehicles', displayType: 'metric', metricCalculation: 'count' }),
    ]
    renderGrid()

    await waitFor(() => expect(screen.getByText('Fahrzeuge gesamt')).toBeInTheDocument())
    // AUT-2691: the card title already names the source, so no caption repeats it under the number.
    expect(screen.queryByText('Fahrzeuge')).not.toBeInTheDocument()
    expect(screen.queryByText(/^vehicles$/i)).not.toBeInTheDocument()
  })

  it('AUT-2449: WHEN a custom-named count widget has an English stored label THEN its subtitle is the German source name', async () => {
    mocks.widgets = [
      widget('custom', '/vehicles', { name: 'Bestand heute', sourceLabel: 'Vehicles', displayType: 'metric', metricCalculation: 'count' }),
    ]
    renderGrid()

    // AUT-2691: the card title already names the source, so no caption repeats it under the number.
    expect(screen.queryByText('Fahrzeuge')).not.toBeInTheDocument()
    expect(screen.queryByText(/^vehicles$/i)).not.toBeInTheDocument()
  })
})



const MARKER = 'acp:dashboard-widgets:test:defaults'

function accessWith(...permissions: string[]): Access {
  return toAccess({ permissions, uiProfile: 'STANDARD', permissionsVersion: 'v' })
}

describe('DashboardWidgetsGrid empty state and role defaults (AUT-1260)', () => {
  beforeEach(() => {
    mocks.widgets = []
  })

  it('WHEN the dashboard is empty THEN "Widget hinzufügen" opens the source picker on the page', () => {
    mocks.access = accessWith('workshop.order.read', 'customer.read')
    renderGrid()
    fireEvent.click(screen.getByRole('button', { name: 'Widget hinzufügen' }))
    expect(screen.getByRole('dialog').textContent).toContain('Werkstattaufträge')
    expect(screen.getByRole('button', { name: 'Werkstattaufträge' }).textContent).toBe('Werkstattaufträge')
  })

  it('WHEN a source is picked THEN a list widget of that source is added and the picker closes', async () => {
    mocks.access = accessWith('customer.read')
    renderGrid()
    fireEvent.click(screen.getByRole('button', { name: 'Widget hinzufügen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Kunden' }))
    expect(mocks.addWidget).toHaveBeenCalledWith(expect.objectContaining({ sourceKey: 'customers', href: '/customers', displayType: 'list' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('WHEN the dashboard already has the list of a source THEN the picker shows the duplicate hint for it (AUT-2855)', () => {
    mocks.access = accessWith('customer.read', 'vehicle.read')
    mocks.widgets = [widget('c1', '/customers', { sourceKey: 'customers', displayType: 'list' })]
    renderGrid('/dashboard?action=dashboard.addWidget')
    expect(screen.getAllByText('Dieses Widget ist schon auf dem Dashboard')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Kunden' }).closest('li')?.textContent).toContain('Zum Dashboard')
  })

  it('WHEN two widgets share a name THEN their remove buttons name the position (AUT-2855)', () => {
    mocks.access = accessWith('vehicle.read')
    mocks.widgets = [widget('a', '/vehicles', { name: 'Fuhrpark' }), widget('b', '/vehicles', { name: 'Werkstatt' }), widget('c', '/vehicles', { name: 'Fuhrpark' })]
    renderGrid()
    const names = screen.getAllByRole('button', { name: /entfernen$/ }).map((button) => button.getAttribute('aria-label'))
    expect(names).toEqual(['Widget Fuhrpark (Position 1) entfernen', 'Widget Werkstatt entfernen', 'Widget Fuhrpark (Position 3) entfernen'])
  })

  it('WHEN a role may not read a source THEN the picker does not offer it (role matrix)', () => {
    mocks.access = accessWith('workshop.order.read', 'customer.read')
    renderGrid()
    fireEvent.click(screen.getByRole('button', { name: 'Widget hinzufügen' }))
    expect(screen.queryByRole('button', { name: 'Eingangsrechnungen' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Fahrzeuge' })).toBeNull()
  })

  it('WHEN the defaults were never offered (also to a user with a stored empty list) THEN they are put in once the access is known and the marker is set', () => {
    window.localStorage.removeItem(MARKER)
    mocks.access = accessWith('workshop.order.read', 'workshop.order.update')
    renderGrid()
    const added = mocks.addWidget.mock.calls.map(([added]) => (added as DashboardWidget).templateKey)
    // addWidget appends, so the defaults go in in template order.
    expect(added).toEqual(['workshopToday', 'workshopReady', 'workshopOverdue', 'workshopPickupToday', 'workshopEstimatePending', 'workshopWaiting'])
    expect(window.localStorage.getItem(MARKER)).toBe('1')
  })

  it('WHEN the user removed every widget after the defaults were offered THEN the dashboard stays empty', () => {
    mocks.access = accessWith('workshop.order.read')
    renderGrid()
    expect(mocks.addWidget).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Widget hinzufügen' })).toBeInTheDocument()
  })

  it('WHEN a user with own widgets meets the release THEN no defaults are added, only the marker is set', () => {
    window.localStorage.removeItem(MARKER)
    mocks.access = accessWith('workshop.order.read')
    mocks.widgets = [widget('own', '/vehicles', { name: 'Vehicles Total', metricCalculation: 'count' })]
    renderGrid()
    expect(mocks.addWidget).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(MARKER)).toBe('1')
  })

  it('WHEN the access is not loaded yet THEN nothing is put in', () => {
    window.localStorage.removeItem(MARKER)
    renderGrid()
    expect(mocks.addWidget).not.toHaveBeenCalled()
  })

  it('WHEN the shipped "Heute fällig" default loads THEN it shows the server total as a number with a translated title', async () => {
    const today = defaultWidgetsForAccess(accessWith('workshop.order.read', 'workshop.order.update')).find((entry) => entry.templateKey === 'workshopToday')
    expect(today?.displayType).toBe('metric')
    mocks.widgets = [{ ...(today as Omit<DashboardWidget, 'id' | 'createdAt'>), id: 'w1', createdAt: '2026-12-07T00:00:00.000Z' }]
    mocks.fetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: 'o1', status: 'SCHEDULED' }, { id: 'o2', status: 'IN_PROGRESS' }], meta: { total: 2 } }),
    })
    renderGrid()
    expect(await screen.findByText('Heute fällig')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument())
    const url = new URL(requestedUrls()[0], 'http://localhost')
    expect(url.searchParams.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS')
    expect(url.searchParams.get('workshopDay')).toBe('today')
    expect(url.searchParams.get('includeDue')).toBe('true')
  })
})

describe('DashboardWidgetsGrid day change (AUT-2846)', () => {
  const OPEN = 'SCHEDULED,INTAKE,IN_PROGRESS'
  const TODAY_HREF = `/workshop/orders?filter_statuses=${OPEN}&filter_scheduled_from=today&filter_scheduled_before=tomorrow`
  const OVERDUE_HREF = `/workshop/orders?filter_statuses=${OPEN}&filter_scheduled_before=today`

  afterEach(() => {
    vi.useRealTimers()
  })

  function scheduledParams() {
    return requestedUrls().map((url) => {
      const params = new URL(url, 'http://localhost').searchParams
      return params.get('workshopDay') ?? `${params.get('scheduledFrom') ?? ''}|${params.get('scheduledBefore') ?? ''}`
    })
  }

  it('WHEN the app stays open past Vienna midnight THEN "Heute fällig" and "Überfällig" ask again with the new day', async () => {
    // 19.12. 22:30 Vienna (21:30 UTC), still the 19th.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-12-19T21:30:00Z') })
    mocks.widgets = [
      widget('today', TODAY_HREF, { sourceKey: 'workshop-orders' }),
      widget('overdue', OVERDUE_HREF, { sourceKey: 'workshop-orders' }),
    ]
    renderGrid()
    await waitFor(() => expect(requestedUrls().length).toBe(2))
    expect(scheduledParams()).toEqual(expect.arrayContaining(['today', '|2026-12-18T23:00:00.000Z']))

    // 20.12. 07:45 Vienna (06:45 UTC): the interval tick finds the new site day.
    await act(async () => {
      vi.setSystemTime(new Date('2026-12-20T06:45:00Z'))
      vi.advanceTimersByTime(60_000)
    })
    await waitFor(() => expect(requestedUrls().length).toBe(4))
    expect(scheduledParams().slice(2)).toEqual(expect.arrayContaining(['today', '|2026-12-19T23:00:00.000Z']))
  })

  it.each([
    ['the tab gets focus', 'focus'],
    ['the page becomes visible', 'visibilitychange'],
  ])('WHEN %s after midnight THEN the widgets ask with the new day without waiting for a timer', async (_label, eventName) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-19T21:30:00Z') })
    mocks.widgets = [widget('overdue', OVERDUE_HREF, { sourceKey: 'workshop-orders' })]
    renderGrid()
    await waitFor(() => expect(requestedUrls().length).toBe(1))

    vi.setSystemTime(new Date('2026-12-20T06:45:00Z'))
    await act(async () => {
      const target = eventName === 'focus' ? window : document
      target.dispatchEvent(new Event(eventName))
    })
    await waitFor(() => expect(requestedUrls().length).toBe(2))
    expect(scheduledParams()[1]).toBe('|2026-12-19T23:00:00.000Z')
  })

  it('WHEN a new day begins THEN "Heute zu kommissionieren" reads again, although its URL stays the same (AUT-2861)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-19T21:30:00Z') })
    mocks.widgets = [widget('picking', '/workshop/pick-list?when=today', { sourceKey: 'workshop-pick-list' })]
    renderGrid()
    await waitFor(() => expect(requestedUrls().length).toBe(1))

    vi.setSystemTime(new Date('2026-12-20T06:45:00Z'))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(requestedUrls().length).toBe(2))
    expect(new Set(requestedUrls())).toEqual(new Set(['/api/workshop/pick-list?page=1&pageSize=100&when=today']))
  })

  it('WHEN the day stays the same THEN no further request goes out', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-19T21:30:00Z') })
    mocks.widgets = [widget('overdue', OVERDUE_HREF, { sourceKey: 'workshop-orders' })]
    renderGrid()
    await waitFor(() => expect(requestedUrls().length).toBe(1))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(requestedUrls().length).toBe(1)
  })
})

describe('DashboardWidgetsGrid list rows link to the record (AUT-1255)', () => {
  const SOURCE_ROUTES: Array<[string, string, string]> = [
    ['workshop-orders', '/workshop/orders', '/workshop/orders/r1'],
    ['purchase-bills', '/purchase-bills', '/purchase-bills/r1'],
    ['purchase-orders', '/purchase-orders', '/purchase-orders/r1'],
    ['sales-orders', '/sales-orders', '/sales-orders/r1'],
    ['inventory', '/inventory', '/inventory/r1/ledger'],
    ['customers', '/customers', '/customers/r1'],
    ['vendors', '/vendors', '/vendors/r1'],
    ['vehicles', '/vehicles', '/vehicles/r1'],
    ['pickerl-due', '/vehicles/pickerl-due', '/vehicles/r1'],
  ]

  it.each(SOURCE_ROUTES)('links every %s row to its record', async (sourceKey, href, expectedHref) => {
    mocks.widgets = [widget('l', href, { sourceKey, displayType: 'list' })]
    mocks.fetchWithAuth.mockImplementation(
      async () => new Response(JSON.stringify({ data: [{ id: 'r1', order_number: 'MARK', vendor_invoice_number: 'MARK', sku: 'MARK', last_name: 'MARK', name: 'MARK', make: 'MARK', plate: 'MARK' }] })),
    )

    renderGrid()

    const link = await screen.findByRole('link', { name: /MARK/ })
    expect(link).toHaveAttribute('href', expectedHref)
    expect(link).toHaveClass('min-h-11')
  })

  it('keeps a row without id as plain text instead of a dead link', async () => {
    mocks.widgets = [widget('l', '/vehicles', { displayType: 'list' })]
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ data: [{ make: 'BMW' }] })))

    renderGrid()

    await waitFor(() => expect(screen.getByText('BMW')).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: /BMW/ })).not.toBeInTheDocument()
  })
})

describe('DashboardWidgetsGrid invoice totals over every match (AUT-2850)', () => {
  const TOTALS = {
    count: 45,
    total_gross: '120000.00',
    outstanding_amount: '105224.16',
    groups: [{ status: 'ISSUED', count: 45, total_gross: '120000.00', outstanding_amount: '105224.16' }],
  }
  const invoiceSum = (href: string) =>
    widget('sum', href, { sourceKey: 'invoices', displayType: 'metric', metricCalculation: 'sum', metricField: 'outstanding_amount' })

  it('WHEN more than 25 invoices are overdue THEN the sum is the server total and no rows are read', async () => {
    mocks.widgets = [invoiceSum('/sales/invoices?filter_status=OVERDUE')]
    mocks.fetchCursorListCount.mockResolvedValue(TOTALS)

    renderGrid()

    expect(await screen.findByText(/105\.224,16/)).toBeInTheDocument()
    expect(mocks.fetchCursorListCount.mock.calls[0][0]).toBe('/api/sales/invoices/aggregate?status=OVERDUE')
    expect(mocks.fetchCursorListCount.mock.calls[0][2]).toEqual({ expectedScopeDigest: 'digest-a' })
    expect(mocks.fetchCursorPageWithCount).not.toHaveBeenCalled()
    expect(screen.queryByTestId('widget-partial-hint')).not.toBeInTheDocument()
  })

  it('WHEN a widget filters invoices on the client THEN the server total is not used and no partial sum is shown', async () => {
    mocks.widgets = [invoiceSum('/sales/invoices?filter_customer.last_name=Huber')]
    mocks.fetchCursorPageWithCount.mockResolvedValue({
      rows: Array.from({ length: 25 }, (_, index) => ({ id: `i${index}`, outstanding_amount: '1.00', customer: { last_name: 'Huber' } })),
      count: 78,
    })

    renderGrid()

    expect(await screen.findByTestId('widget-partial-withheld')).toHaveTextContent('Keine Summe: nur 25 von 78 geladen')
    expect(mocks.fetchCursorListCount).not.toHaveBeenCalled()
  })

  it('WHEN the totals cannot be loaded THEN the card shows the load error, never a number', async () => {
    mocks.widgets = [invoiceSum('/sales/invoices')]
    mocks.fetchCursorListCount.mockRejectedValue(new Error('boom'))

    renderGrid()

    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument()
    expect(screen.queryByText(/€/)).not.toBeInTheDocument()
  })
})

describe('DashboardWidgetsGrid scoped invoice widgets (AUT-2340, ADR-0038)', () => {
  const invoiceWidget = () => widget('inv', '/sales/invoices?filter_status=OVERDUE', { sourceKey: 'invoices' })

  it('WHEN the scope handshake is not ready THEN the invoice widget sends no request, and reads once it is', async () => {
    mocks.scope = { ready: false, quarantined: false, blocking: false, refreshRequired: false, digest: undefined }
    mocks.widgets = [invoiceWidget()]
    const { rerender } = renderGridWithRerender()
    expect(mocks.fetchCursorPageWithCount).not.toHaveBeenCalled()
    expect(screen.getByText('Widget wird geladen…')).toBeInTheDocument()
    expect(screen.queryByText('Keine Daten für dieses Widget.')).not.toBeInTheDocument()

    mocks.scope = { ready: true, quarantined: false, blocking: false, refreshRequired: false, digest: 'digest-a' }
    rerender()
    await waitFor(() => expect(mocks.fetchCursorPageWithCount).toHaveBeenCalledTimes(1))
    const [listUrl, countUrl, , expectedDigest] = mocks.fetchCursorPageWithCount.mock.calls[0]
    expect(listUrl).toContain('/api/sales/invoices?pagination=cursor')
    expect(listUrl).toContain('status=OVERDUE')
    expect(countUrl).toBe('/api/sales/invoices/capped-count?status=OVERDUE')
    expect(expectedDigest).toBe('digest-a')
  })

  it('WHEN the scope is quarantined without a needed refresh THEN no read is sent and the card is loading', () => {
    mocks.scope = { ready: true, quarantined: true, blocking: false, refreshRequired: false, digest: 'digest-a' }
    mocks.widgets = [invoiceWidget()]
    renderGrid()
    expect(mocks.fetchCursorPageWithCount).not.toHaveBeenCalled()
  })

  it('WHEN the handshake failed THEN the card shows the load error and "Erneut versuchen" restarts the handshake, never "Keine Daten"', () => {
    mocks.scope = { ready: false, quarantined: false, blocking: true, refreshRequired: false, digest: undefined }
    mocks.widgets = [invoiceWidget()]
    renderGrid()
    expect(mocks.fetchCursorPageWithCount).not.toHaveBeenCalled()
    expect(screen.queryByText('Keine Daten für dieses Widget.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(mocks.retryScopeHandshake).toHaveBeenCalledTimes(1)
  })

  it('WHEN a quarantine needs an explicit refresh THEN no read, no stale rows and no "Keine Daten": an error with "Erneut versuchen"', async () => {
    mocks.widgets = [{ ...invoiceWidget(), displayType: 'list' }]
    const { rerender } = renderGridWithRerender()
    await screen.findByText(/RE-1/)

    mocks.scope = { ready: true, quarantined: true, blocking: false, refreshRequired: true, digest: 'digest-a' }
    mocks.fetchCursorPageWithCount.mockClear()
    rerender()
    expect(screen.queryByText(/RE-1/)).not.toBeInTheDocument()
    expect(screen.queryByText('Keine Daten für dieses Widget.')).not.toBeInTheDocument()
    expect(mocks.fetchCursorPageWithCount).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(mocks.retryScopeHandshake).toHaveBeenCalledTimes(1)
  })

  it('WHEN the scope digest changes THEN the widget reads again under the new scope', async () => {
    mocks.widgets = [invoiceWidget()]
    const { rerender } = renderGridWithRerender()
    await waitFor(() => expect(mocks.fetchCursorPageWithCount).toHaveBeenCalledTimes(1))

    mocks.scope = { ready: true, quarantined: false, blocking: false, refreshRequired: false, digest: 'digest-b' }
    rerender()
    await waitFor(() => expect(mocks.fetchCursorPageWithCount).toHaveBeenCalledTimes(2))
    expect(mocks.fetchCursorPageWithCount.mock.calls[1][3]).toBe('digest-b')
  })
})

describe('DashboardWidgetsGrid day card place (AUT-2851)', () => {
  /** Stored widgets as the API returns them: no `templateKey`, the name of a role default is its key. */
  const stored = (names: string[]) => names.map((name, index) => widget(`w${index}`, '/workshop/orders', { name, metricCalculation: 'count' }))
  const cardOrder = async (names: string[]) => {
    mocks.widgets = stored(names)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <DashboardWidgetsGrid sourcesByKey={dashboardWidgetSourcesByKey} dayCard={<div data-widget-id="day-card" />} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(container.querySelector('.dashboard-widgets-grid')).not.toBeNull())
    return [...container.querySelectorAll('.dashboard-widgets-grid > *')].map((card) => card.getAttribute('data-widget-id'))
  }

  it.each([
    ['the default order', ['workshopToday', 'workshopReady', 'workshopOverdue', 'workshopWaiting'], ['w0', 'w1', 'w2', 'day-card', 'w3']],
    [
      'the earlier six-card order, with overdue last',
      ['workshopToday', 'workshopReady', 'workshopPickupToday', 'workshopEstimatePending', 'workshopWaiting', 'workshopOverdue'],
      ['w0', 'w1', 'day-card', 'w2', 'w3', 'w4', 'w5'],
    ],
    ['no day widgets', ['Vehicles Total'], ['day-card', 'w0']],
  ])('WHEN the stored widgets have %s THEN the day card takes its place among them', async (_label, names, expected) => {
    expect(await cardOrder(names)).toEqual(expected)
  })
})
