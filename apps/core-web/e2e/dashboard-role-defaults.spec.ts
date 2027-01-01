import { test, expect, type Locator, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import workshopEn from '../../../locales/en/workshop.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { DE_SHELL } from './helpers/de-shell'
import { expectPaletteActions, openPalette } from './utils/palette'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { mockGewaehrleistungDueRow } from './utils/gewaehrleistung-due-rows'
import { heightOf } from './utils/height-of'
import { settledBoxes } from './utils/settled-boxes'
import { cancelledByNavigation } from './utils/cancelled-by-navigation'
import { addLocalDays, formatLocalDateInZone, zonedWallClockToUtc } from '../src/lib/format/timezone'
import { NO_VENDOR_CREDITS } from './utils/vendor-credit-mock'
import { mockSetupStatus, routeSetupStatus, SETUP_STEP_IDS } from './utils/tenant-setup-mock'

/**
 * AUT-1260: a first-time user sees role defaults with real numbers; each links to the filtered order list; the empty
 * state offers "Widget hinzufügen". All API calls are mocked; any console error, failed request or response >= 400
 * fails the test.
 */

const WIDGET_STORAGE_KEY = 'acp:dashboard-widgets:e2e-test-user'
const TEMPLATES = workshopDe.dashboard.templates
const SITE_TIME_ZONE = 'Europe/Vienna'

const atVienna = (dayOffset: number, hour: number) => {
  const today = formatLocalDateInZone(new Date(), SITE_TIME_ZONE)
  const [year, month, day] = addLocalDays(today, dayOffset).split('-').map(Number)
  return zonedWallClockToUtc(SITE_TIME_ZONE, year, month, day, hour, 0).toISOString()
}

type OrderRow = ReturnType<typeof createMockWorkshopOrder> & { scheduled_start_at: string | null }

const ORDER_ROWS: OrderRow[] = [
  { ...createMockWorkshopOrder({ id: 'o1', order_number: 'WA-1', status: 'SCHEDULED' }), scheduled_start_at: atVienna(0, 10) },
  { ...createMockWorkshopOrder({ id: 'o2', order_number: 'WA-2', status: 'IN_PROGRESS' }), scheduled_start_at: atVienna(0, 14) },
  { ...createMockWorkshopOrder({ id: 'o3', order_number: 'WA-3', status: 'COMPLETED' }), scheduled_start_at: atVienna(-1, 9) },
  { ...createMockWorkshopOrder({ id: 'o4', order_number: 'WA-4', status: 'SCHEDULED' }), scheduled_start_at: atVienna(-2, 9) },
]

/** AUT-2860: the counter cases, apart from the four rows above so their numbers stay. */
const COUNTER_ROWS = [
  { ...createMockWorkshopOrder({ id: 'c1', order_number: 'WA-11', status: 'COMPLETED' }), pickup_promised_at: atVienna(0, 16) },
  { ...createMockWorkshopOrder({ id: 'c2', order_number: 'WA-12', status: 'IN_PROGRESS' }), pickup_promised_at: atVienna(0, 17) },
  { ...createMockWorkshopOrder({ id: 'c3', order_number: 'WA-13', status: 'COMPLETED' }), pickup_promised_at: atVienna(0, 8), vehicle_handed_over_at: atVienna(0, 9) },
  { ...createMockWorkshopOrder({ id: 'c4', order_number: 'WA-14', status: 'SCHEDULED' }), pickup_promised_at: atVienna(1, 9), estimate_state: 'PENDING' },
  { ...createMockWorkshopOrder({ id: 'c5', order_number: 'WA-15', status: 'IN_PROGRESS' }), tasks: [{ status: 'WAITING_PARTS' }] },
]

type MockOrder = (typeof ORDER_ROWS)[number] & {
  pickup_promised_at?: string
  vehicle_handed_over_at?: string | null
  estimate_state?: string
  tasks?: Array<{ status: string }>
}

/** AUT-2849: the API's pickup rule (finished or invoiced, not handed over). */
const readyForPickup = (row: { status: string; vehicle_handed_over_at?: string | null }) =>
  (row.status === 'COMPLETED' || row.status === 'INVOICED') && !row.vehicle_handed_over_at

/** AUT-4022: `includeDue` adds what is still owed up to the end of today, an earlier appointment or a promised pickup. */
const upToToday = (instant: string | null | undefined) =>
  instant != null && formatLocalDateInZone(new Date(instant), SITE_TIME_ZONE) <= formatLocalDateInZone(new Date(), SITE_TIME_ZONE)

/** Server-side filter of the order API: statuses, pickup, half-open ranges, one site day, KVA state and waiting tasks. */
function filterOrders(rows: MockOrder[], params: URLSearchParams) {
  const statuses = params.get('statuses')?.split(',')
  const from = params.get('scheduledFrom')
  const before = params.get('scheduledBefore')
  const day = params.get('workshopDay')
  const onDay = (instant: string) => formatLocalDateInZone(new Date(instant), SITE_TIME_ZONE) === (day === 'today' ? formatLocalDateInZone(new Date(), SITE_TIME_ZONE) : day)
  const inRange = (value: string | null | undefined, gte: string | null, lt: string | null) =>
    (!gte && !lt) || (value != null && (!gte || value >= gte) && (!lt || value < lt))
  const pickupFrom = params.get('pickupFrom')
  const pickupBefore = params.get('pickupBefore')
  const estimates = params.get('estimateStates')
  const waiting = params.get('waitingTasks') === 'true'
  return rows.filter(
    (row) =>
      (!statuses || statuses.includes(row.status)) &&
      (params.get('readyForPickup') !== 'true' || readyForPickup(row)) &&
      inRange(row.scheduled_start_at, from, before) &&
      (!day ||
        (row.scheduled_start_at ? onDay(row.scheduled_start_at) : row.status !== 'SCHEDULED' && onDay(row.createdAt)) ||
        (params.get('includeDue') === 'true' && (upToToday(row.scheduled_start_at) || upToToday(row.pickup_promised_at)))) &&
      inRange(row.pickup_promised_at, pickupFrom, pickupBefore) &&
      (!(pickupFrom || pickupBefore) || !row.vehicle_handed_over_at) &&
      (!estimates || estimates.split(',').includes(row.estimate_state ?? '')) &&
      (!waiting || Boolean(row.tasks?.some((task) => task.status.startsWith('WAITING_')))),
  )
}

const GW_ROWS = [mockGewaehrleistungDueRow(0)]
const GW_DUE_PATH = '/api/vehicle-stock/gewaehrleistung-due'

/** Collects console errors, failed requests and error responses of the whole flow. */
function trackProblems(page: Page) {
  const problems: string[] = []
  const isCancelled = cancelledByNavigation(page)
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    if (!isCancelled(request)) problems.push(`requestfailed: ${request.url()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  return problems
}

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** The widget grid is on screen and none of its cards is loading any more. */
async function widgetsLoaded(page: Page) {
  const grid = page.locator('.dashboard-widgets-grid')
  await expect(grid).toBeVisible()
  await expect(grid.getByText(DE_COMMON.dashboard.loadingWidget)).toHaveCount(0)
}

/** Polls the height: the cards are replaced once when the stored widgets arrive, so a one-off read can hit a removed node. */
async function expectTouchTarget(locator: Locator) {
  await expect.poll(async () => (await locator.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
}

type StoredWidget = Record<string, unknown> & { id: string; createdAt: string }

/**
 * In-memory widget server (AUT-1256): the defaults are added through POST /api/dashboard-widgets, so the mock must
 * keep them and serve them back on the refetch, ordered like the real API (createdAt asc, id asc).
 */
async function mockWidgetStore(page: Page, { defaultsOffered: initialOffered = false, widgets = [] }: { defaultsOffered?: boolean; widgets?: StoredWidget[] } = {}) {
  let stored: StoredWidget[] = widgets
  let defaultsOffered = initialOffered
  const defaultsCalls: Array<{ widgets: Array<{ name: string }> }> = []
  const replaceCalls: Array<{ widgets: StoredWidget[] }> = []
  let defaultsAnswered = false
  let storedWidgetsServed = false
  await page.route(/.*\/api\/dashboard-widgets(\/[^/?]+)?(\?.*)?$/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'DELETE') {
      const id = decodeURIComponent(path.split('/').pop() ?? '')
      stored = stored.filter((widget) => widget.id !== id)
      await route.fulfill({ status: 204 })
      return
    }
    if (request.method() === 'PATCH') {
      const id = decodeURIComponent(path.split('/').pop() ?? '')
      stored = stored.map((widget) => (widget.id === id ? { ...widget, ...request.postDataJSON() } : widget))
      await route.fulfill(json(stored.find((widget) => widget.id === id)))
      return
    }
    if (request.method() === 'POST' && path.endsWith('/import')) {
      const body = request.postDataJSON() as { widgets: Array<Record<string, unknown>> }
      const imported = body.widgets.map((widget, index) => ({ ...widget, id: `imported-${index}`, createdAt: widget.createdAt ?? new Date().toISOString() }) as StoredWidget)
      stored = [...imported, ...stored]
      await route.fulfill(json({ imported: imported.length, skipped: 0 }))
      return
    }
    if (request.method() === 'POST' && path.endsWith('/defaults')) {
      // AUT-2339: like the API, the templates are created once, in order, and only on an empty dashboard.
      const body = request.postDataJSON() as { widgets: Array<Record<string, unknown>> }
      defaultsCalls.push(body as (typeof defaultsCalls)[number])
      const created = !defaultsOffered && stored.length === 0 ? body.widgets : []
      defaultsOffered = true
      const base = Date.now() - created.length
      stored = created.map((widget, index) => ({ ...widget, id: `server-${index}`, createdAt: new Date(base + index).toISOString() }) as StoredWidget)
      // The page shows the templates at once and swaps them for the stored ones (new ids, new cards) after this answer.
      // Answering while the first cards still load would cancel their reads, which `trackProblems` reports as failed.
      if (created.length > 0) await widgetsLoaded(page)
      await route.fulfill(json({ created: created.length }))
      defaultsAnswered = true
      return
    }
    if (request.method() === 'POST' && path.endsWith('/replace')) {
      // AUT-2854: like the API, the list is replaced in one step; widgets without a time keep the given order.
      const body = request.postDataJSON() as { widgets: StoredWidget[] }
      replaceCalls.push(body)
      const base = Date.now() - body.widgets.length
      stored = body.widgets.map((widget, index) => ({ ...widget, createdAt: widget.createdAt ?? new Date(base + index).toISOString() }))
      defaultsOffered = true
      await route.fulfill({ status: 204 })
      return
    }
    if (request.method() === 'POST') {
      const created = { ...request.postDataJSON(), createdAt: new Date().toISOString() } as StoredWidget
      stored = [created, ...stored]
      await route.fulfill({ ...json(created), status: 201 })
      return
    }
    const data = [...stored].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    const isRefetch = defaultsAnswered
    await route.fulfill(json({ data, defaultsOffered }))
    if (isRefetch) storedWidgetsServed = true
  })
  return { defaultsCalls, replaceCalls, storedWidgetsServed: () => storedWidgetsServed }
}

/** Every other dashboard card answers with an empty, valid result (the cards are not under test here). */
async function mockDashboardRest(page: Page) {
  // The setup checklist is not under test: nothing left to do, so it stays away.
  await routeSetupStatus(page, mockSetupStatus(SETUP_STEP_IDS))
  // Strg+K also asks the server for the typed word, shortly after the last key.
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) => route.fulfill({ contentType: 'application/x-ndjson', body: '' }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0 } })),
  )
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/workshop/resources']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  for (const path of ['/api/customers', '/api/vehicles', '/api/tyre-sets', '/api/inventory']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json({ data: [], meta: { total: 0 } })))
  }
}

/** AUT-2340: invoice rows with a due date relative to now; the mock filters them by `status` like the API (open, overdue). */
const DAY_MS = 86_400_000
const invoice = (id: string, status: string, outstanding: string, dueInDays: number) => ({
  id,
  invoice_number: `RE-${id}`,
  status,
  outstanding_amount: outstanding,
  total_gross: '120.00',
  due_date: new Date(Date.now() + dueInDays * DAY_MS).toISOString(),
  customer: { id: `c-${id}`, type: 'PRIVATE', first_name: 'Anna', last_name: `Kunde${id}` },
})
const INVOICE_ROWS = [
  invoice('1', 'ISSUED', '120.00', -10),
  invoice('2', 'ISSUED', '120.00', -3),
  invoice('3', 'ISSUED', '120.00', 14),
  invoice('4', 'PAID', '0.00', -20),
  invoice('5', 'DRAFT', '0.00', 30),
]

function filterInvoices(rows: typeof INVOICE_ROWS, params: URLSearchParams) {
  const status = params.get('status')
  const open = (row: (typeof INVOICE_ROWS)[number]) => row.status === 'ISSUED' && Number(row.outstanding_amount) > 0
  if (status === 'OPEN') return rows.filter(open)
  if (status === 'OVERDUE') return rows.filter((row) => open(row) && new Date(row.due_date).getTime() < Date.now())
  return rows
}

/** AUT-2857: the finance cards read sums and rows of the receivables, bill, bank and dunning APIs. */
type FinanceMock = {
  modules?: boolean
  payWeek?: { count: number; amount: string }
  skonto?: { count: number; amount: string }
  bank?: { unmatchedCount: number; unmatchedOpenAmount: string }
  dunning?: { noticeCount: number; invoiceCount: number; outstandingTotal: string }
  overdueTotal?: { invoiceCount: number; totalOverdue: string }
  failOverdue?: boolean
}

const NONE = { count: 0, amount: '0.00' }

async function mockFinance(page: Page, invoices: typeof INVOICE_ROWS, finance: FinanceMock) {
  const overdue = filterInvoices(invoices, new URLSearchParams({ status: 'OVERDUE' }))
  const rows = filterInvoices(invoices, new URLSearchParams({ status: 'OPEN' }))
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .map((row) => ({
      id: row.id,
      invoiceNumber: row.invoice_number,
      customerName: row.customer.last_name,
      outstanding: row.outstanding_amount,
      currency: 'EUR',
      dueDate: row.due_date.slice(0, 10),
      daysOverdue: Math.max(0, Math.round((Date.now() - new Date(row.due_date).getTime()) / DAY_MS)),
      bucket: new Date(row.due_date).getTime() < Date.now() ? 'DAYS_1_30' : 'NOT_DUE',
    }))
  const summary = finance.overdueTotal ?? {
    invoiceCount: overdue.length,
    totalOverdue: overdue.reduce((sum, row) => sum + Number(row.outstanding_amount), 0).toFixed(2),
  }
  const state = { failOverdue: finance.failOverdue ?? false }
  /** Paths of every finance request, to prove that a member without the right sends none. */
  const requests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(finance\/(receivables|dunning)|purchase-invoices\/summary|bank-reconciliation)/.test(path)) requests.push(path)
  })
  if (finance.modules) {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
      window.localStorage.setItem('e2e-dunning-enabled', 'true')
    })
  }
  // AUT-2779: the payables page, which the bill card opens, also lists the open supplier credit.
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) => route.fulfill(json(NO_VENDOR_CREDITS)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes/expected'), (route) => route.fulfill(json({ data: [] })))
  const list = await mockCursorList(page, {
    path: '/api/finance/receivables',
    rows,
    filterRows: (all, params) => (params.get('overdueOnly') === 'true' ? all.filter((row) => row.bucket !== 'NOT_DUE') : all),
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) =>
    state.failOverdue
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      : route.fulfill(
          json({
            referenceDate: formatLocalDateInZone(new Date(), SITE_TIME_ZONE),
            totalOutstanding: summary.totalOverdue,
            ...summary,
            nonEurInvoiceCount: 0,
            totalCustomerCredit: '0.00',
            creditInvoiceCount: 0,
            buckets: [],
          }),
        ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/deposits'), (route) => route.fulfill(json({ items: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/summary'), (route) =>
    route.fulfill(json({ open: NONE, overdue: NONE, due_soon: NONE, pay_week: finance.payWeek ?? NONE, skonto: finance.skonto ?? NONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/summary'), (route) =>
    route.fulfill(json({ matchedCount: 0, ignoredCount: 0, followUpCount: 0, ...(finance.bank ?? { unmatchedCount: 0, unmatchedOpenAmount: '0.00' }) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/dunning/due-summary'), (route) =>
    route.fulfill(json(finance.dunning ?? { noticeCount: 0, invoiceCount: 0, outstandingTotal: '0.00' })),
  )
  return { list, requests, state }
}

async function mockDashboard(page: Page, { role, permissions, invoices = [], orders = ORDER_ROWS, store, finance = {} }: { role?: string; permissions?: string[]; invoices?: typeof INVOICE_ROWS; orders?: MockOrder[]; store?: Parameters<typeof mockWidgetStore>[1]; finance?: FinanceMock } = {}) {
  if (role) await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
  if (permissions) await page.addInitScript((value) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(value)), permissions)
  await mockDashboardRest(page)
  const invoiceRequests = await mockCursorList(page, { path: '/api/sales/invoices', rows: invoices, filterRows: filterInvoices })
  const { defaultsCalls, replaceCalls, storedWidgetsServed } = await mockWidgetStore(page, store)
  await mockCursorList(page, { path: GW_DUE_PATH, rows: GW_ROWS })
  // The filtered order list prefetches the detail of a row on hover/intent; unmocked it answers 502 and fails `problems`.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop\/orders\/[^/?]+(\?.*)?$/), (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()
    const row = orders.find((order) => order.id === id)
    return route.fulfill(row ? json(row) : { status: 404, contentType: 'application/json', body: '{}' })
  })
  const orderRequests = await mockCursorList(page, { path: '/api/workshop/orders', rows: orders, filterRows: filterOrders })
  const financeRequests = await mockFinance(page, invoices, finance)
  return Object.assign(orderRequests, { invoiceRequests, defaultsCalls, replaceCalls, storedWidgetsServed, finance: financeRequests })
}

/** An empty dashboard whose defaults were already offered: the source picker is its primary action. */
async function seedEmptyDashboard(page: Page) {
  await page.addInitScript(([key]) => {
    window.localStorage.setItem(key, '[]')
    window.localStorage.setItem(`${key}:defaults`, '1')
  }, [WIDGET_STORAGE_KEY])
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

/** One image of the whole widget grid: the viewport grows to hold it, then the first and last card must be fully in it. */
async function attachWholeGrid(page: Page, testInfo: TestInfo, name: string) {
  await widgetsLoaded(page)
  const grid = page.locator('.dashboard-widgets-grid')
  const width = page.viewportSize()?.width ?? 1280
  const gridHeight = (await grid.boundingBox())?.height ?? 0
  // The extra height keeps the sticky header and the phone's bottom bar off the grid.
  await page.setViewportSize({ width, height: Math.ceil(gridHeight) + 320 })
  await grid.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  for (const card of [grid.locator('> *').first(), grid.locator('> *').last()]) await expect(card).toBeInViewport({ ratio: 1 })
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-1260: role default widgets on the dashboard', () => {
  test('first visit shows Heute fällig, Fertig zur Abholung and Überfällig with numbers; click opens the filtered list', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    const requests = await mockDashboard(page)

    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    const card = (title: string) => grid.locator('> *').filter({ has: page.getByRole('button', { name: title, exact: true }) })
    // AUT-4022: the two appointments of today and the one missed two days ago.
    await expect(card(TEMPLATES.workshopToday).getByText('3', { exact: true })).toBeVisible()
    await expect(card(TEMPLATES.workshopReady).getByText('1', { exact: true })).toBeVisible()
    await expect(card(TEMPLATES.workshopOverdue).getByText('1', { exact: true })).toBeVisible()
    await grid.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-role-defaults-de-desktop')

    // Leaving while another widget still loads cancels its read.
    await expect.poll(requests.storedWidgetsServed).toBe(true)
    await grid.getByRole('button', { name: TEMPLATES.workshopToday, exact: true }).click()
    await expect(page).toHaveURL(/\/workshop\/orders\?filter_status=today/)
    await expect(page.getByTestId('workshop-order-quick-filter-today')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('WA-1')).toBeVisible()
    await expect(page.getByText('WA-2')).toBeVisible()
    await expect(page.getByText('WA-3')).toHaveCount(0)
    await expect(page.getByText('WA-4')).toBeVisible()
    expect(requests.list.some((url) => url.searchParams.get('statuses') === 'SCHEDULED,INTAKE,IN_PROGRESS' && url.searchParams.get('includeDue') === 'true')).toBe(true)
    await attach(page, testInfo, 'dashboard-today-link-filtered-list-de-desktop')
    expect(problems).toEqual([])
  })

  for (const width of [1280, 375]) {
    test(`AUT-2872: a walk-in without appointment raises "Heute fällig" by one and is listed as such (${width}px)`, async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await page.setViewportSize({ width, height: 900 })
      const orders = [...ORDER_ROWS]
      const requests = await mockDashboard(page, { orders })
      await page.goto('/dashboard')

      const grid = page.locator('.dashboard-widgets-grid')
      const today = grid.locator('> *').filter({ has: page.getByRole('button', { name: TEMPLATES.workshopToday, exact: true }) })
      // The stored widgets replace the shown cards once; screenshot only after that.
      await expect.poll(requests.storedWidgetsServed).toBe(true)
      await widgetsLoaded(page)
      // AUT-4022: the tile also counts WA-4, whose appointment was two days ago.
      await expect(today.getByText('3', { exact: true })).toBeVisible()
      await today.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `dashboard-today-before-walk-in-de-${width}`)

      orders.push({ ...createMockWorkshopOrder({ id: 'o5', order_number: 'WA-5', status: 'INTAKE' }), createdAt: new Date().toISOString(), scheduled_start_at: null })
      await page.reload()
      await expect(today.getByText('4', { exact: true })).toBeVisible()
      await widgetsLoaded(page)
      await today.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `dashboard-today-after-walk-in-de-${width}`)

      await grid.getByRole('button', { name: TEMPLATES.workshopToday, exact: true }).click()
      await expect(page).toHaveURL(/filter_status=today/)
      for (const number of ['WA-1', 'WA-2', 'WA-4', 'WA-5']) await expect(page.getByText(number)).toBeVisible()
      await expect(page.getByText('WA-3')).toHaveCount(0)
      await expect(page.getByText(workshopDe.orders.list.noAppointment)).toHaveCount(1)
      await page.getByText(workshopDe.orders.list.noAppointment).scrollIntoViewIfNeeded()
      await attach(page, testInfo, `dashboard-today-list-with-walk-in-de-${width}`)
      expect(problems).toEqual([])
    })
  }

  test('AUT-2872: a day without cars shows 0 and an empty list', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    const requests = await mockDashboard(page, { orders: [] })
    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    const today = grid.locator('> *').filter({ has: page.getByRole('button', { name: TEMPLATES.workshopToday, exact: true }) })
    await expect(today.getByText('0', { exact: true })).toBeVisible()
    await expect.poll(requests.storedWidgetsServed).toBe(true)
    await grid.getByRole('button', { name: TEMPLATES.workshopToday, exact: true }).click()
    await expect(page).toHaveURL(/filter_status=today/)
    await expect(page.getByText(DE_COMMON.dataTable.noResults)).toBeVisible()
    await attach(page, testInfo, 'dashboard-today-list-empty-de-desktop')
    expect(problems).toEqual([])
  })

  test('AUT-2872: a failing order read shows an error on the card, not 0', async ({ page }, testInfo) => {
    // Only the stored day tile: creating the defaults would wait for every card to load, which failing reads delay.
    const widget = {
      id: 'today', name: 'workshopToday', sourceKey: 'workshop-orders', sourceLabel: 'workshop-orders',
      href: '/workshop/orders?filter_status=today', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-10-01T00:00:00.000Z',
    }
    const requests = await mockDashboard(page, { store: { defaultsOffered: true, widgets: [widget] } })
    requests.failList = true
    await page.goto('/dashboard')

    const today = page
      .locator('.dashboard-widgets-grid > *')
      .filter({ has: page.getByRole('button', { name: TEMPLATES.workshopToday, exact: true }) })
    // The card comes first; its error only after the app has repeated the failed read a second later.
    await expect(today).toBeVisible()
    await expect(today.getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible()
    await expect(today.getByText('0', { exact: true })).toHaveCount(0)
    await today.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-today-load-error-de-desktop')
  })

  test('AUT-2339: first visit offers the templates once, in template order', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    const { defaultsCalls, storedWidgetsServed } = await mockDashboard(page)
    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    await expect(grid.getByRole('button', { name: TEMPLATES.workshopToday, exact: true })).toBeVisible()
    await expect.poll(() => defaultsCalls.length).toBe(1)
    await expect.poll(storedWidgetsServed).toBe(true)
    expect(defaultsCalls[0].widgets.map((widget) => widget.name).slice(0, 3)).toEqual(['workshopToday', 'workshopReady', 'workshopOverdue'])
    // The refetch shows the server order, not the order the requests happened to finish in.
    expect((await grid.locator('h2').allTextContents()).slice(0, 3)).toEqual([TEMPLATES.workshopToday, TEMPLATES.workshopReady, TEMPLATES.workshopOverdue])
    // The first row must be readable: its three titles are the scenario's end state.
    await grid.locator('h2').first().scrollIntoViewIfNeeded()
    await expect(grid.locator('h2').nth(2)).toBeInViewport()
    await attach(page, testInfo, 'dashboard-defaults-fixed-order-de-desktop')
    expect(defaultsCalls).toHaveLength(1)
    expect(problems).toEqual([])
  })

  for (const width of [1280, 768, 375]) {
    test(`AUT-2339: a dashboard emptied on purpose stays empty in a fresh browser context at ${width}px`, async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await page.setViewportSize({ width, height: 800 })
      // Server state: templates were offered (on another device), then every widget was removed. This context has an empty localStorage.
      const { defaultsCalls } = await mockDashboard(page, { store: { defaultsOffered: true } })
      await page.goto('/dashboard')

      await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
      const add = page.getByRole('button', { name: workshopDe.dashboard.addWidget })
      await expect(add).toBeVisible()
      await expect.poll(heightOf(add)).toBeGreaterThanOrEqual(44)
      await expectTouchTarget(page.getByRole('button', { name: workshopDe.dashboard.widgetOptionsAria }))
      await add.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `dashboard-add-widget-empty-de-${width}`)
      expect(defaultsCalls).toHaveLength(0)
      expect(await page.locator('.dashboard-widgets-grid').count()).toBe(0)
      expect(problems).toEqual([])
    })
  }

  test('defaults are usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const { storedWidgetsServed } = await mockDashboard(page)
    await page.goto('/dashboard')

    const title = page.locator('.dashboard-widgets-grid').getByRole('button', { name: TEMPLATES.workshopToday, exact: true })
    await expect(title).toBeVisible()
    await expect.poll(storedWidgetsServed).toBe(true)
    await expectTouchTarget(title)
    await title.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-role-defaults-de-375')
  })

  test('empty dashboard offers Widget hinzufügen and adds a source without leaving the page', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    await mockDashboard(page)
    await seedEmptyDashboard(page)

    await page.goto('/dashboard')

    await test.step('empty dashboard adds a source from Widget hinzufügen', async () => {
      await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
      const add = page.getByRole('button', { name: workshopDe.dashboard.addWidget })
      await add.scrollIntoViewIfNeeded()
      await expect.poll(heightOf(add)).toBeGreaterThanOrEqual(44)
      await attach(page, testInfo, 'dashboard-empty-state-de-desktop')

      await add.click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await attach(page, testInfo, 'dashboard-source-picker-de-desktop')

      await page.getByRole('dialog').getByRole('button', { name: 'Werkstattaufträge' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page).toHaveURL(/\/dashboard$/)
      const widgets = page.locator('.dashboard-widgets-grid')
      await expect(widgets.getByText('WA-1')).toBeVisible()
      await widgets.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-widget-added-from-picker-de-desktop')
      expect(problems).toEqual([])
    })

    await test.step('Gewährleistung source from the catalog opens the list with the same window on click', async () => {
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByRole('option', { name: new RegExp(workshopDe.dashboard.addWidget) }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Gewährleistung endet' }).click()
      const widgets = page.locator('.dashboard-widgets-grid')
      await expect(widgets.getByText('GW-100')).toBeVisible()
      await widgets.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-gewaehrleistung-widget-added-de-desktop')

      await widgets.getByRole('button', { name: 'Gewährleistung endet', exact: true }).click()
      await expect(page).toHaveURL(/\/vehicles\/gewaehrleistung-due\?days=30/)
      await expect(page.getByLabel('Zeitraum')).toHaveValue('30')
      await expect(page.getByText('GW-100')).toBeVisible()
      await expect(page.getByText('Anzahl nicht verfügbar')).toHaveCount(0)
      await expect(page.getByText(`${GW_ROWS.length} Treffer`)).toBeVisible()
      await attach(page, testInfo, 'dashboard-gewaehrleistung-widget-link-list-de-desktop')
      expect(problems).toEqual([])
      await page.goBack()
    })

    await test.step('Cmd+K Widget hinzufügen opens the source picker', async () => {
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByRole('option', { name: new RegExp(workshopDe.dashboard.addWidget) }).click()
      await expect(page.getByRole('dialog', { name: workshopDe.dashboard.pickSourceTitle })).toBeVisible()
      await attach(page, testInfo, 'dashboard-cmdk-add-widget-de-desktop')
    })
  })

  /** AUT-2849: one finished and one invoiced car stand in the yard; an invoiced, collected one does not count. */
  const pickupRows = (): Array<(typeof ORDER_ROWS)[number] & { vehicle_handed_over_at?: string | null }> => [
    ...ORDER_ROWS.map((row) => ({ ...row })),
    { ...createMockWorkshopOrder({ id: 'o5', order_number: 'WA-5', status: 'INVOICED' }), scheduled_start_at: atVienna(-3, 9) },
    { ...createMockWorkshopOrder({ id: 'o6', order_number: 'WA-6', status: 'INVOICED' }), scheduled_start_at: atVienna(-4, 9), vehicle_handed_over_at: atVienna(-1, 17) },
  ]
  const readyCard = (page: Page) =>
    page.locator('.dashboard-widgets-grid > *').filter({ has: page.getByRole('button', { name: TEMPLATES.workshopReady, exact: true }) })
  const storedReadyWidget = {
    id: 'ready', name: 'workshopReady', sourceKey: 'workshop-orders', sourceLabel: 'workshop-orders',
    href: '/workshop/orders?filter_statuses=COMPLETED', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-10-01T00:00:00.000Z',
  }

  for (const width of [1280, 375]) {
    test(`AUT-2849: Fertig zur Abholung counts invoiced cars, drops after the handover and opens the same list at ${width}px`, async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await page.setViewportSize({ width, height: 800 })
      const rows = pickupRows()
      // A widget stored before AUT-2849 still carries the COMPLETED link.
      const { list } = await mockDashboard(page, { orders: rows, store: { defaultsOffered: true, widgets: [storedReadyWidget] } })
      await page.goto('/dashboard')

      await expect(readyCard(page).getByText('2', { exact: true })).toBeVisible()
      await readyCard(page).scrollIntoViewIfNeeded()
      await attach(page, testInfo, `aut-2849-widget-before-handover-de-${width}`)

      rows.find((row) => row.id === 'o3')!.vehicle_handed_over_at = new Date().toISOString()
      await page.reload()
      await expect(readyCard(page).getByText('1', { exact: true })).toBeVisible()
      await readyCard(page).scrollIntoViewIfNeeded()
      await attach(page, testInfo, `aut-2849-widget-after-handover-de-${width}`)

      const title = readyCard(page).getByRole('button', { name: TEMPLATES.workshopReady, exact: true })
      if (width < 768) await expectTouchTarget(title)
      await title.click()
      await expect(page).toHaveURL(/\/workshop\/orders\?filter_status=pickup/)
      const chip = page.getByTestId('workshop-order-quick-filter-pickup')
      await expect(chip).toHaveAttribute('aria-pressed', 'true')
      await expect(chip).toContainText(workshopDe.orders.list.quickFilters.pickup)
      if (width < 768) await expectTouchTarget(chip)
      await expect(page.getByText('WA-5').first()).toBeVisible()
      for (const number of ['WA-3', 'WA-6', 'WA-1']) await expect(page.getByText(number)).toHaveCount(0)
      expect(list.at(-1)?.searchParams.get('readyForPickup')).toBe('true')
      await attach(page, testInfo, `aut-2849-list-pickup-filter-de-${width}`)
      expect(problems).toEqual([])
    })
  }

  test('AUT-2849: no car in the yard shows a real zero and an empty list', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    const rows = pickupRows().filter((row) => !readyForPickup(row))
    await mockDashboard(page, { orders: rows, store: { defaultsOffered: true, widgets: [storedReadyWidget] } })
    await page.goto('/dashboard')

    await expect(readyCard(page).getByText('0', { exact: true })).toBeVisible()
    await readyCard(page).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'aut-2849-widget-empty-de-1280')
    await readyCard(page).getByRole('button', { name: TEMPLATES.workshopReady, exact: true }).click()
    await expect(page.getByTestId('workshop-order-quick-filter-pickup')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(workshopDe.orders.list.emptyViewElsewhere_other.replace('{{formatted}}', String(rows.length)))).toBeVisible()
    await attach(page, testInfo, 'aut-2849-list-pickup-empty-de-1280')
    expect(problems).toEqual([])
  })

  test('AUT-2849: a failing order API shows the widget error, not a zero', async ({ page }, testInfo) => {
    await mockDashboard(page, { store: { defaultsOffered: true, widgets: [storedReadyWidget] } })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    )
    await page.goto('/dashboard')

    // The card comes first; its error only after the app has repeated the failed read a second later.
    await expect(readyCard(page)).toBeVisible()
    await expect(readyCard(page).getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible()
    await expect(readyCard(page).getByText('0', { exact: true })).toHaveCount(0)
    await readyCard(page).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'aut-2849-widget-error-de-1280')
  })

  test.describe('AUT-2860: counter widgets of a SALES user', () => {
    const counter = [
      { key: 'workshopPickupToday', numbers: ['WA-11', 'WA-12'], absent: ['WA-13', 'WA-14'], url: /filter_pickup_from=today&filter_pickup_before=tomorrow/, shot: 'pickup-today' },
      { key: 'workshopEstimatePending', numbers: ['WA-14'], absent: ['WA-12', 'WA-15'], url: /filter_estimate_state=PENDING/, shot: 'estimate-pending' },
      { key: 'workshopWaiting', numbers: ['WA-15'], absent: ['WA-12', 'WA-14'], url: /filter_status=waiting/, shot: 'waiting' },
    ] as const

    for (const width of [1280, 375]) {
      test(`first visit shows the six counter widgets and no supplier bills at ${width}px`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        await page.setViewportSize({ width, height: 800 })
        const { defaultsCalls, storedWidgetsServed } = await mockDashboard(page, { role: 'SALES', orders: COUNTER_ROWS })
        await page.goto('/dashboard')

        const grid = page.locator('.dashboard-widgets-grid')
        await expect.poll(storedWidgetsServed).toBe(true)
        const six = [TEMPLATES.workshopToday, TEMPLATES.workshopReady, TEMPLATES.workshopOverdue, TEMPLATES.workshopPickupToday, TEMPLATES.workshopEstimatePending, TEMPLATES.workshopWaiting]
        await expect.poll(async () => (await grid.locator('h2').allTextContents()).slice(0, 6)).toEqual(six)
        await expect(grid.getByRole('button', { name: TEMPLATES.purchaseBillsOpen, exact: true })).toHaveCount(0)
        expect(defaultsCalls[0].widgets.map((widget) => widget.name)).not.toContain('purchaseBillsOpen')
        const pickup = grid.getByRole('button', { name: TEMPLATES.workshopPickupToday, exact: true })
        await expectTouchTarget(pickup)
        // Today, ready, overdue, pickup today, estimate pending, waiting. Today: WA-12 and WA-15 are walk-ins (AUT-2872).
        const numbers = ['2', '1', '0', '2', '1', '1']
        for (const [index, title] of six.entries()) {
          const card = grid.locator('> *').filter({ has: page.getByRole('button', { name: title, exact: true }) })
          await expect(card.getByText(numbers[index], { exact: true })).toBeVisible()
        }
        await attachWholeGrid(page, testInfo, `dashboard-sales-counter-widgets-de-${width}`)
        expect(problems).toEqual([])
      })
    }

    for (const { key, numbers, absent, url, shot } of counter) {
      test(`${key}: the number matches the list it opens with one click`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        const { storedWidgetsServed } = await mockDashboard(page, { role: 'SALES', orders: COUNTER_ROWS })
        await page.goto('/dashboard')

        const grid = page.locator('.dashboard-widgets-grid')
        const title = grid.getByRole('button', { name: TEMPLATES[key], exact: true })
        const card = grid.locator('> *').filter({ has: page.getByRole('button', { name: TEMPLATES[key], exact: true }) })
        await expect.poll(storedWidgetsServed).toBe(true)
        await expect(card.getByText(String(numbers.length), { exact: true })).toBeVisible()
        await title.click()
        await expect(page).toHaveURL(url)
        for (const number of numbers) await expect(page.getByText(number, { exact: true })).toBeVisible()
        for (const number of absent) await expect(page.getByText(number, { exact: true })).toHaveCount(0)
        await attach(page, testInfo, `dashboard-sales-${shot}-list-de-desktop`)
        expect(problems).toEqual([])
      })
    }

    test('workshopOverdue: the number matches the list it opens with one click', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const { storedWidgetsServed } = await mockDashboard(page, { role: 'SALES' })
      await page.goto('/dashboard')

      const grid = page.locator('.dashboard-widgets-grid')
      const title = grid.getByRole('button', { name: TEMPLATES.workshopOverdue, exact: true })
      await expect.poll(storedWidgetsServed).toBe(true)
      await expect(grid.locator('> *').filter({ has: page.getByRole('button', { name: TEMPLATES.workshopOverdue, exact: true }) }).getByText('1', { exact: true })).toBeVisible()
      await title.click()
      await expect(page).toHaveURL(/filter_scheduled_before=today/)
      await expect(page.getByText('WA-4', { exact: true })).toBeVisible()
      for (const number of ['WA-1', 'WA-2', 'WA-3']) await expect(page.getByText(number, { exact: true })).toHaveCount(0)
      await attach(page, testInfo, 'dashboard-sales-overdue-list-de-desktop')
      expect(problems).toEqual([])
    })

    test('a failing order API shows the error on the new widgets, not a zero', async ({ page }, testInfo) => {
      const { storedWidgetsServed } = await mockDashboard(page, { role: 'SALES' })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
      )
      await page.goto('/dashboard')

      const grid = page.locator('.dashboard-widgets-grid')
      await expect.poll(storedWidgetsServed).toBe(true)
      const card = grid.locator('> *').filter({ has: page.getByRole('button', { name: TEMPLATES.workshopPickupToday, exact: true }) })
      await expect(card.getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible()
      await expect(card.getByText('0', { exact: true })).toHaveCount(0)
      await card.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-sales-counter-error-de-desktop')
    })

    test('no counter cases: the new widgets show a real zero', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const { storedWidgetsServed } = await mockDashboard(page, { role: 'SALES', orders: [] })
      await page.goto('/dashboard')

      const grid = page.locator('.dashboard-widgets-grid')
      await expect.poll(storedWidgetsServed).toBe(true)
      for (const { key } of counter) {
        const card = grid.locator('> *').filter({ has: page.getByRole('button', { name: TEMPLATES[key], exact: true }) })
        await expect(card.getByText('0', { exact: true })).toBeVisible()
      }
      await attachWholeGrid(page, testInfo, 'dashboard-sales-counter-zero-de-desktop')
      expect(problems).toEqual([])
    })

    test('a saved, customised dashboard stays unchanged', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const own = { id: 'own', name: 'Mein Widget', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'metric', createdAt: '2026-10-01T00:00:00.000Z' }
      const { defaultsCalls } = await mockDashboard(page, { role: 'SALES', orders: COUNTER_ROWS, store: { defaultsOffered: true, widgets: [own] } })
      await page.goto('/dashboard')

      await widgetsLoaded(page)
      const grid = page.locator('.dashboard-widgets-grid')
      await expect(grid.locator('h2')).toHaveText(['Mein Widget'])
      expect(defaultsCalls).toHaveLength(0)
      await grid.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-sales-custom-unchanged-de-desktop')
      expect(problems).toEqual([])
    })
  })

  test.describe('AUT-2854: add a widget and reset to the role templates', () => {
    const texts = workshopDe.dashboard
    const titles = (page: Page) => page.locator('.dashboard-widgets-grid h2')
    const addButton = (page: Page) => page.getByRole('button', { name: texts.addWidget, exact: true })
    const options = (page: Page) => page.getByRole('button', { name: texts.widgetOptionsAria })
    const removeWidget = (page: Page, title: string) =>
      page.getByRole('button', { name: DE_COMMON.dashboard.removeWidgetAria.replace('{{name}}', title), exact: true }).click()

    /** First visit: the templates are on screen and stored; returns their titles in order. */
    async function openWithTemplates(page: Page) {
      const mock = await mockDashboard(page)
      await page.goto('/dashboard')
      await expect.poll(mock.storedWidgetsServed).toBe(true)
      await widgetsLoaded(page)
      return { mock, templates: await titles(page).allTextContents() }
    }

    async function removeTwo(page: Page) {
      await removeWidget(page, TEMPLATES.workshopToday)
      await removeWidget(page, TEMPLATES.workshopOverdue)
      await expect(page.getByRole('button', { name: TEMPLATES.workshopOverdue, exact: true })).toHaveCount(0)
      await widgetsLoaded(page)
    }

    async function openResetQuestion(page: Page) {
      await options(page).click()
      await page.getByRole('menuitem', { name: texts.resetWidgets }).click()
      const question = page.getByRole('alertdialog', { name: texts.resetWidgetsTitle })
      await expect(question).toBeVisible()
      return question
    }

    for (const width of [1280, 768, 375]) {
      test(`Widget hinzufügen and the reset menu stay above the widgets at ${width}px`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        await page.setViewportSize({ width, height: 800 })
        await openWithTemplates(page)

        await expectTouchTarget(addButton(page))
        await expectTouchTarget(options(page))
        await addButton(page).scrollIntoViewIfNeeded()
        await attach(page, testInfo, `dashboard-add-widget-with-widgets-de-${width}`)

        await addButton(page).click()
        await expect(page.getByRole('dialog', { name: texts.pickSourceTitle })).toBeVisible()
        expect(problems).toEqual([])
      })
    }

    for (const width of [1280, 375]) {
      test(`two widgets removed: reset restores the templates in order, undo brings the old list back at ${width}px`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        await page.setViewportSize({ width, height: 800 })
        const { mock, templates } = await openWithTemplates(page)
        await removeTwo(page)
        const reduced = await titles(page).allTextContents()
        expect(reduced).toHaveLength(templates.length - 2)

        const question = await openResetQuestion(page)
        const confirm = question.getByRole('button', { name: texts.resetWidgetsConfirm })
        await expectTouchTarget(confirm)
        await attach(page, testInfo, `dashboard-reset-question-de-${width}`)
        await confirm.click()

        await expect(titles(page)).toHaveText(templates)
        await expect(page.getByText(texts.widgetsReset)).toBeVisible()
        await widgetsLoaded(page)
        await titles(page).first().scrollIntoViewIfNeeded()
        await attach(page, testInfo, `dashboard-reset-template-order-de-${width}`)

        // The removal toasts carry an undo too: use the one of the reset.
        await page.locator('[data-sonner-toast]').filter({ hasText: texts.widgetsReset }).getByRole('button', { name: DE_COMMON.dashboard.undoRemoveWidget }).click()
        await expect(titles(page)).toHaveText(reduced)
        await expect.poll(() => mock.replaceCalls.length).toBe(2)
        await widgetsLoaded(page)
        await titles(page).first().scrollIntoViewIfNeeded()
        await attach(page, testInfo, `dashboard-reset-undone-de-${width}`)
        expect(problems).toEqual([])
      })
    }

    test('cancelling the question changes nothing', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const { mock } = await openWithTemplates(page)
      await removeTwo(page)
      const reduced = await titles(page).allTextContents()

      const question = await openResetQuestion(page)
      await question.getByRole('button', { name: texts.resetWidgetsCancel }).click()

      await expect(question).toHaveCount(0)
      await expect(titles(page)).toHaveText(reduced)
      expect(mock.replaceCalls).toHaveLength(0)
      await attach(page, testInfo, 'dashboard-reset-cancelled-de-1280')
      expect(problems).toEqual([])
    })

    test('a failed reset keeps the old widgets and says so', async ({ page }, testInfo) => {
      await openWithTemplates(page)
      await removeTwo(page)
      const reduced = await titles(page).allTextContents()
      await page.route(/.*\/api\/dashboard-widgets\/replace$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))

      const question = await openResetQuestion(page)
      await question.getByRole('button', { name: texts.resetWidgetsConfirm }).click()

      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
      await expect(titles(page)).toHaveText(reduced)
      await expect(page.getByText(texts.widgetsReset)).toHaveCount(0)
      await attach(page, testInfo, 'dashboard-reset-failed-de-1280')
    })

    test('an emptied dashboard is reset to the templates from Strg+K', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await mockDashboard(page, { store: { defaultsOffered: true } })
      await page.goto('/dashboard')
      await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()

      await expectPaletteActions(page, [new RegExp(texts.addWidget), new RegExp(texts.resetWidgets)], () =>
        attach(page, testInfo, 'dashboard-cmdk-add-and-reset-de-1280'),
      )
      const input = await openPalette(page)
      await input.fill('zurücksetzen')
      await page.getByRole('option', { name: new RegExp(texts.resetWidgets) }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: texts.resetWidgetsConfirm }).click()

      await expect(titles(page).first()).toHaveText(TEMPLATES.workshopToday)
      await widgetsLoaded(page)
      await titles(page).first().scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-reset-from-empty-de-1280')
      expect(problems).toEqual([])
    })

    test('English: menu and question are translated', async ({ page }, testInfo) => {
      await openWithTemplates(page)
      await page.getByRole('button', { name: DE_SHELL.user.accountEmail }).click()
      await page.getByTestId('language-option-en').click()
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await page.keyboard.press('Escape')

      const en = workshopEn.dashboard
      await expect(page.getByRole('button', { name: en.addWidget, exact: true })).toBeVisible()
      await page.getByRole('button', { name: en.widgetOptionsAria }).click()
      await page.getByRole('menuitem', { name: en.resetWidgets }).click()
      await expect(page.getByRole('alertdialog', { name: en.resetWidgetsTitle })).toBeVisible()
      await attach(page, testInfo, 'dashboard-reset-question-en-1280')
    })
  })

  test.describe('Pickerl module off (AUT-1265)', () => {
    const pickerlWidget = (id: string) => ({ id, name: 'Pickerl', sourceKey: 'pickerl-due', sourceLabel: 'Pickerl', href: '/vehicles/pickerl-due', displayType: 'metric', createdAt: '2026-10-01T00:00:00.000Z' })
    const hiddenNote = (count: number) => (count === 1 ? DE_COMMON.dashboard.hiddenWidgets_one : DE_COMMON.dashboard.hiddenWidgets_other).replace('{{count}}', String(count))

    async function seed(page: Page, widgets: unknown[]) {
      await mockDashboard(page)
      await page.addInitScript(([key]) => {
        window.localStorage.setItem(`${key}:defaults`, '1')
        window.localStorage.setItem('e2e-pickerl-disabled', 'true')
      }, [WIDGET_STORAGE_KEY])
      await page.route(/.*\/api\/dashboard-widgets(\?.*)?$/, (route) =>
        route.request().method() === 'GET' ? route.fulfill(json({ data: widgets })) : route.fallback(),
      )
    }

    for (const width of [1280, 375]) {
      test(`only Pickerl widgets: empty state, add button and hidden note at ${width}px`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        await page.setViewportSize({ width, height: 800 })
        await seed(page, [pickerlWidget('pk1')])
        await page.goto('/dashboard')

        await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
        await expect(page.getByRole('button', { name: workshopDe.dashboard.addWidget })).toBeVisible()
        const note = page.getByTestId('widgets-hidden-note')
        await expect(note).toHaveText(hiddenNote(1))
        await note.scrollIntoViewIfNeeded()
        await attach(page, testInfo, `dashboard-hidden-pickerl-empty-state-de-${width}`)
        expect(problems).toEqual([])
      })

      test(`visible widget plus two hidden Pickerl widgets: note below the grid at ${width}px`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        await page.setViewportSize({ width, height: 800 })
        await seed(page, [
          { id: 'w1', name: 'Werkstattaufträge', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'metric', createdAt: '2026-10-01T00:00:00.000Z' },
          pickerlWidget('pk1'),
          pickerlWidget('pk2'),
        ])
        await page.goto('/dashboard')

        await expect(page.locator('.dashboard-widgets-grid')).toBeVisible()
        const note = page.getByTestId('widgets-hidden-note')
        await expect(note).toHaveText(hiddenNote(2))
        await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toHaveCount(0)
        await note.scrollIntoViewIfNeeded()
        await attach(page, testInfo, `dashboard-hidden-pickerl-note-below-grid-de-${width}`)
        expect(problems).toEqual([])
      })
    }
  })

  test.describe('AUT-2340: ACCOUNTING default widgets', () => {
    test('first visit shows Überfällige and Offene Rechnungen with server numbers, no workshop day widgets; click opens the filtered list', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const requests = await mockDashboard(page, { role: 'ACCOUNTING', invoices: INVOICE_ROWS })
      await page.goto('/dashboard')

      const grid = page.locator('.dashboard-widgets-grid')
      const card = (title: string) => grid.locator('> *').filter({ has: page.getByRole('button', { name: title, exact: true }) })
      await expect(card(TEMPLATES.invoicesOverdue).getByText('2', { exact: true })).toBeVisible()
      await expect(grid.getByRole('button', { name: TEMPLATES.invoicesOpen, exact: true })).toBeVisible()
      await expect(grid.getByText('RE-3')).toBeVisible()
      for (const title of [TEMPLATES.workshopToday, TEMPLATES.workshopReady, TEMPLATES.workshopOverdue]) {
        await expect(grid.getByRole('button', { name: title, exact: true })).toHaveCount(0)
      }
      // Sums come from the receivables API over every match, the rows from one page sorted by due date.
      expect(requests.finance.requests).toContain('/api/finance/receivables/summary')
      expect(requests.finance.list.list.every((url) => url.searchParams.get('sortField') === 'dueDate' && url.searchParams.get('sortDirection') === 'asc')).toBe(true)
      expect(requests.invoiceRequests.list).toHaveLength(0)
      await grid.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-accounting-finance-widgets-de-desktop')
      await expect.poll(requests.storedWidgetsServed).toBe(true)

      await grid.getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true }).click()
      await expect(page).toHaveURL(/\/finance\/receivables\?overdueOnly=true/)
      expect(problems).toEqual([])
    })

    test('finance widgets are usable at 375px with 44px targets', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 800 })
      const { storedWidgetsServed } = await mockDashboard(page, { role: 'ACCOUNTING', invoices: INVOICE_ROWS })
      await page.goto('/dashboard')

      const title = page.locator('.dashboard-widgets-grid').getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true })
      await expect(title).toBeVisible()
      await expect.poll(storedWidgetsServed).toBe(true)
      await expectTouchTarget(title)
      await title.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-accounting-finance-widgets-de-375')
    })

    test('no invoices: the overdue widget shows a real zero, no error', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const { storedWidgetsServed } = await mockDashboard(page, { role: 'ACCOUNTING' })
      await page.goto('/dashboard')

      const grid = page.locator('.dashboard-widgets-grid')
      const card = grid.locator('> *').filter({ has: page.getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true }) })
      await expect(card.getByText('0', { exact: true })).toBeVisible()
      await grid.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-accounting-no-invoices-de-desktop')
      await expect.poll(storedWidgetsServed).toBe(true)
      expect(problems).toEqual([])
    })

    test('Widget hinzufügen offers the invoices source to ACCOUNTING', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await mockDashboard(page, { role: 'ACCOUNTING', invoices: INVOICE_ROWS })
      await seedEmptyDashboard(page)
      await page.goto('/dashboard')
      await page.getByRole('button', { name: workshopDe.dashboard.addWidget }).click()
      await expect(page.getByRole('dialog').getByRole('button', { name: 'Ausgangsrechnungen' })).toBeVisible()
      await attach(page, testInfo, 'dashboard-accounting-source-picker-de-desktop')
      expect(problems).toEqual([])
    })

    test('a member without the invoice read permission gets no finance widgets and the source picker does not offer the invoices source', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await mockDashboard(page, { permissions: ['customer.read'], invoices: INVOICE_ROWS })
      await page.goto('/dashboard')
      await expect(page.getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: TEMPLATES.invoicesOpen, exact: true })).toHaveCount(0)
      await page.getByRole('button', { name: workshopDe.dashboard.addWidget }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Ausgangsrechnungen' })).toHaveCount(0)
      await attach(page, testInfo, 'dashboard-tech-no-finance-widgets-de-desktop')
      expect(problems).toEqual([])
    })
  })

  test.describe('AUT-2857: ACCOUNTING finance cards', () => {
    const FINANCE: FinanceMock = {
      modules: true,
      overdueTotal: { invoiceCount: 45, totalOverdue: '105224.16' },
      payWeek: { count: 3, amount: '4210.50' },
      skonto: { count: 1, amount: '980.00' },
      bank: { unmatchedCount: 7, unmatchedOpenAmount: '2326.80' },
      dunning: { noticeCount: 4, invoiceCount: 6, outstandingTotal: '1800.00' },
    }
    const titles = [
      TEMPLATES.invoicesOverdue,
      TEMPLATES.purchaseBillsDue,
      TEMPLATES.bankOpenLines,
      TEMPLATES.dunningDue,
      TEMPLATES.invoicesOpen,
    ]
    const cardOf = (page: Page, title: string) =>
      page.locator('.dashboard-widgets-grid > *').filter({ has: page.getByRole('button', { name: title, exact: true }) })

    for (const width of [1280, 375]) {
      test(`cards answer what is open and due today at ${width}px`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        // Tall enough for every card, so the fixed bottom bar of the phone shell covers none in the screenshot.
        await page.setViewportSize({ width, height: 1700 })
        const mocks = await mockDashboard(page, { role: 'ACCOUNTING', invoices: INVOICE_ROWS, finance: FINANCE })
        await page.goto('/dashboard')

        const overdue = cardOf(page, TEMPLATES.invoicesOverdue)
        await expect(overdue.getByText('45', { exact: true })).toBeVisible()
        await expect(overdue.getByText('€ 105.224,16')).toBeVisible()
        const bills = cardOf(page, TEMPLATES.purchaseBillsDue)
        await expect(bills.getByText('3', { exact: true })).toBeVisible()
        await expect(bills.getByText('€ 4.210,50')).toBeVisible()
        await expect(bills.getByRole('link', { name: 'Skonto endet bald: 1 · € 980,00' })).toBeVisible()
        await expect(cardOf(page, TEMPLATES.bankOpenLines).getByText('€ 2.326,80')).toBeVisible()
        const dunning = cardOf(page, TEMPLATES.dunningDue)
        await expect(dunning.getByText('4', { exact: true })).toBeVisible()
        await expect(dunning.getByText('6 Rechnungen')).toBeVisible()

        // Oldest first, each with number, customer, open amount and due date.
        const rows = cardOf(page, TEMPLATES.invoicesOpen).locator('li')
        await expect(rows).toHaveCount(3)
        await expect(rows.nth(0)).toContainText('RE-1 · Kunde1')
        await expect(rows.nth(0)).toContainText(/€\s120,00 · fällig am \d{1,2}\. \S+ \d{4}/)
        await expect(rows.nth(1)).toContainText('RE-2 · Kunde2')
        await expect(rows.nth(2)).toContainText('RE-3 · Kunde3')

        await expect.poll(mocks.storedWidgetsServed).toBe(true)
        await expect(page.locator('.dashboard-widgets-grid h2').first()).toHaveText(TEMPLATES.invoicesOverdue)
        for (const title of titles) await expectTouchTarget(cardOf(page, title).locator('a').first())
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
        await testInfo.attach(`dashboard-finance-cards-de-${width}`, {
          body: await page.locator('.dashboard-widgets-grid').screenshot(),
          contentType: 'image/png',
        })
        expect(problems).toEqual([])
      })
    }

    test('each card opens its filtered list with one click', async ({ page }, testInfo) => {
      const mocks = await mockDashboard(page, { role: 'ACCOUNTING', invoices: INVOICE_ROWS, finance: FINANCE })
      // The match marks of the bank list, which the bank card opens.
      await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/match-overview'), (route) => route.fulfill(json({ data: [] })))
      // The count of the bill list, which the bill card opens.
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/capped-count'), (route) => route.fulfill(json({ count: 0, isCapped: false })))
      await page.goto('/dashboard')
      await expect.poll(mocks.storedWidgetsServed).toBe(true)

      const targets: Array<[string, RegExp, RegExp]> = [
        [TEMPLATES.invoicesOverdue, /^45/, /\/finance\/receivables\?overdueOnly=true$/],
        [TEMPLATES.purchaseBillsDue, /^3/, /\/finance\/payables\?filter_due=pay_week$/],
        [TEMPLATES.purchaseBillsDue, /^Skonto/, /\/finance\/payables\?filter_due=skonto$/],
        [TEMPLATES.bankOpenLines, /^7/, /\/finance\/bank-reconciliation$/],
        [TEMPLATES.dunningDue, /^4/, /\/finance\/receivables\?overdueOnly=true$/],
      ]
      for (const [title, link, url] of targets) {
        await cardOf(page, title).getByRole('link', { name: link }).click()
        await expect(page).toHaveURL(url)
        if (title === TEMPLATES.dunningDue) {
          await expect(page.getByRole('cell', { name: 'RE-1', exact: true })).toBeVisible()
          await expect(page.getByRole('cell', { name: 'RE-3', exact: true })).toHaveCount(0)
          await attach(page, testInfo, 'dashboard-finance-card-filtered-list-de-desktop')
        }
        await page.goBack()
        await expect(page).toHaveURL(/\/dashboard$/)
      }
    })

    test('nothing open: every card shows a real zero', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const mocks = await mockDashboard(page, { role: 'ACCOUNTING', finance: { modules: true } })
      await page.goto('/dashboard')

      for (const title of titles.slice(0, 4)) await expect(cardOf(page, title).getByText('0', { exact: true })).toBeVisible()
      await expect(cardOf(page, TEMPLATES.invoicesOpen).getByText(DE_COMMON.dashboard.noWidgetData)).toBeVisible()
      await expect.poll(mocks.storedWidgetsServed).toBe(true)
      await testInfo.attach('dashboard-finance-cards-empty-de-desktop', {
        body: await page.locator('.dashboard-widgets-grid').screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })

    test('a failed sum shows an error with retry, never a zero', async ({ page }, testInfo) => {
      const stored = { id: 'w0', name: 'invoicesOverdue', sourceKey: 'invoices', sourceLabel: 'invoices', href: '/sales/invoices?filter_status=OVERDUE', displayType: 'metric', createdAt: '2026-10-01T00:00:00.000Z' }
      // Stored before this visit: the first-visit mock would wait for every card, and this one ends in an error.
      const mocks = await mockDashboard(page, { role: 'ACCOUNTING', finance: { ...FINANCE, failOverdue: true }, store: { defaultsOffered: true, widgets: [stored] } })
      await page.goto('/dashboard')

      const overdue = cardOf(page, TEMPLATES.invoicesOverdue)
      await expect(overdue.getByTestId('dashboard-card-error')).toBeVisible({ timeout: 15_000 })
      await expect(overdue.getByText('0', { exact: true })).toHaveCount(0)
      await overdue.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-finance-cards-error-de-desktop')

      mocks.finance.state.failOverdue = false
      await overdue.getByRole('button', { name: DE_COMMON.dashboard.retry }).click()
      await expect(overdue.getByText('€ 105.224,16')).toBeVisible()
    })

    test('without the finance rights the stored cards are absent and no refused request is sent', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const stored = ['invoicesOverdue', 'invoicesOpen', 'purchaseBillsDue', 'bankOpenLines', 'dunningDue'].map((name, index) => ({
        id: `w${index}`,
        name,
        sourceKey: 'purchase-bills',
        sourceLabel: name,
        href: '/customers',
        displayType: 'metric',
        createdAt: `2026-10-01T00:00:0${index}.000Z`,
      }))
      const mocks = await mockDashboard(page, {
        permissions: ['customer.read'],
        finance: FINANCE,
        store: { defaultsOffered: true, widgets: stored },
      })
      const invoiceCalls: string[] = []
      page.on('request', (request) => {
        const path = new URL(request.url()).pathname
        if (path.startsWith('/api/sales/invoices')) invoiceCalls.push(path)
      })
      await page.goto('/dashboard')

      await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
      for (const title of titles) await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0)
      expect(mocks.finance.requests).toEqual([])
      expect(invoiceCalls).toEqual([])
      await attach(page, testInfo, 'dashboard-finance-cards-no-right-de-desktop')
      expect(problems).toEqual([])
    })

    test('with bank and dunning switched off their cards are absent and not requested', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const mocks = await mockDashboard(page, { role: 'ACCOUNTING', invoices: INVOICE_ROWS, finance: { ...FINANCE, modules: false } })
      await page.goto('/dashboard')

      await expect(cardOf(page, TEMPLATES.purchaseBillsDue).getByText('€ 4.210,50')).toBeVisible()
      await expect(page.getByRole('button', { name: TEMPLATES.bankOpenLines, exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: TEMPLATES.dunningDue, exact: true })).toHaveCount(0)
      expect(mocks.finance.requests.filter((path) => /dunning|bank-reconciliation/.test(path))).toEqual([])
      await expect.poll(mocks.storedWidgetsServed).toBe(true)
      await testInfo.attach('dashboard-finance-cards-modules-off-de-desktop', {
        body: await page.locator('.dashboard-widgets-grid').screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  })

  test.describe('AUT-2869: a widget click says which filter the list shows', () => {
    const chips = workshopDe.orders.list.quickFilters
    const marksDe = workshopDe.orders.list.filterMarks
    const mark = (page: Page, field: string) => page.getByTestId(`workshop-order-filter-mark-${field}`)
    const orderChip = (page: Page, key: string) => page.getByTestId(`workshop-order-quick-filter-${key}`)
    const widgetTitle = (page: Page, title: string) => page.locator('.dashboard-widgets-grid').getByRole('button', { name: title, exact: true })

    /** First visit with the role defaults, clicked once every card has loaded (leaving earlier cancels reads). */
    async function clickTemplate(page: Page, title: string) {
      const problems = trackProblems(page)
      const requests = await mockDashboard(page)
      // Header sums and count of the bill list, which `purchaseBillsOpen` opens.
      await mockPurchaseInvoiceSummary(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/capped-count'), (route) => route.fulfill(json({ count: 0, isCapped: false })))
      await page.goto('/dashboard')
      await expect.poll(requests.storedWidgetsServed).toBe(true)
      await widgetsLoaded(page)
      await widgetTitle(page, title).click()
      return problems
    }

    const TEMPLATE_CHIPS = [
      { name: 'workshopToday', title: TEMPLATES.workshopToday, chip: 'workshop-order-quick-filter-today' },
      { name: 'workshopReady', title: TEMPLATES.workshopReady, chip: 'workshop-order-quick-filter-pickup' },
      { name: 'purchaseBillsOpen', title: TEMPLATES.purchaseBillsOpen, chip: 'status-quick-filter-POSTED' },
    ]
    for (const { name, title, chip } of TEMPLATE_CHIPS) {
      test(`template ${name} presses its chip`, async ({ page }, testInfo) => {
        const problems = await clickTemplate(page, title)
        await expect(page.getByTestId(chip)).toHaveAttribute('aria-pressed', 'true')
        await expect(page.getByTestId('workshop-order-filter-marks')).toHaveCount(0)
        await attach(page, testInfo, `aut-2869-template-${name}-chip-de-1280`)
        expect(problems).toEqual([])
      })
    }

    // AUT-2857: with the receivables right both invoice cards lead to the open items, which have their own filter bar.
    const RECEIVABLE_TARGETS = [
      { name: 'invoicesOverdue', title: TEMPLATES.invoicesOverdue, url: /\/finance\/receivables\?overdueOnly=true$/, overdueOnly: 'true' },
      { name: 'invoicesOpen', title: TEMPLATES.invoicesOpen, url: /\/finance\/receivables$/, overdueOnly: 'false' },
    ]
    for (const { name, title, url, overdueOnly } of RECEIVABLE_TARGETS) {
      test(`template ${name} opens the open items with its filter`, async ({ page }) => {
        const problems = await clickTemplate(page, title)
        await expect(page).toHaveURL(url)
        await expect(page.getByRole('button', { name: deFinance.receivables.filters.overdueOnly, exact: true })).toHaveAttribute('aria-pressed', overdueOnly)
        expect(problems).toEqual([])
      })
    }

    test('template workshopByStatus names its four open statuses as a removable mark', async ({ page }, testInfo) => {
      const problems = await clickTemplate(page, TEMPLATES.workshopByStatus)
      // Its statuses (AUT-2863) are those of no chip: "open" leaves out the completed orders.
      const statuses = mark(page, 'statuses')
      await expect(statuses).toHaveText(marksDe.status.replace('{{value}}', 'Geplant, Annahme, In Bearbeitung, Abgeschlossen'))
      await expect(orderChip(page, 'open')).toHaveAttribute('aria-pressed', 'false')
      await attach(page, testInfo, 'aut-2869-template-workshopByStatus-mark-de-1280')
      await statuses.click()
      await expect(orderChip(page, 'open')).toHaveAttribute('aria-pressed', 'true')
      expect(problems).toEqual([])
    })

    test('the "Abgeschlossen" row of Aufträge nach Status presses "done, not invoiced"', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      const requests = await mockDashboard(page)
      await page.goto('/dashboard')
      await expect.poll(requests.storedWidgetsServed).toBe(true)
      await widgetsLoaded(page)
      await page.locator('.dashboard-widgets-grid').getByRole('link', { name: /^Abgeschlossen \d+$/ }).click()
      await expect(orderChip(page, 'ready')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('workshop-order-filter-marks')).toHaveCount(0)
      await attach(page, testInfo, 'aut-2869-row-completed-chip-de-1280')
      expect(problems).toEqual([])
    })

    test('template gewaehrleistungDue opens the list on its 30 day window', async ({ page }, testInfo) => {
      const problems = await clickTemplate(page, TEMPLATES.gewaehrleistungDue)
      await expect(page.getByRole('combobox', { name: /Zeitraum/ })).toHaveValue('30')
      await attach(page, testInfo, 'aut-2869-template-gewaehrleistungDue-window-de-1280')
      expect(problems).toEqual([])
    })

    for (const width of [1280, 375]) {
      test(`template workshopOverdue names its filters as removable marks at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 800 })
        const problems = await clickTemplate(page, TEMPLATES.workshopOverdue)
        await expect(mark(page, 'statuses')).toHaveText(marksDe.status.replace('{{value}}', chips.open))
        const before = mark(page, 'scheduled_before')
        await expect(before).toHaveText(marksDe.scheduledBefore.replace('{{value}}', marksDe.today))
        await expect(orderChip(page, 'open')).toHaveAttribute('aria-pressed', 'false')
        if (width < 768) await expectTouchTarget(before)
        await expect(page.getByText('WA-4').first()).toBeVisible()
        await expect(page.getByText('WA-1')).toHaveCount(0)
        await attach(page, testInfo, `aut-2869-overdue-marks-de-${width}`)

        await before.click()
        await expect(page).not.toHaveURL(/filter_scheduled_before/)
        await expect(orderChip(page, 'open')).toHaveAttribute('aria-pressed', 'true')
        await expect(page.getByTestId('workshop-order-filter-marks')).toHaveCount(0)
        await expect(page.getByText('WA-1').first()).toBeVisible()
        await attach(page, testInfo, `aut-2869-overdue-mark-removed-de-${width}`)
        expect(problems).toEqual([])
      })
    }

    // A donut of all orders under an own name: it stays a pie, while the role default is a bar list (AUT-2863).
    const donut = {
      id: 'donut', name: 'Alle Aufträge je Status', sourceKey: 'workshop-orders', sourceLabel: 'workshop-orders',
      href: '/workshop/orders', displayType: 'donut', groupByField: 'status', createdAt: '2026-10-01T00:00:00.000Z',
    }
    /** One status only, so the donut has exactly the segment under test. */
    const ordersIn = (status: string) => [{ ...createMockWorkshopOrder({ id: 's1', order_number: 'WA-9', status }), scheduled_start_at: atVienna(-1, 9) }]

    async function clickSegment(page: Page, status: string) {
      const requests = await mockDashboard(page, { orders: ordersIn(status), store: { defaultsOffered: true, widgets: [donut] } })
      await page.goto('/dashboard')
      await widgetsLoaded(page)
      await page.getByTestId('widget-donut-slice').first().click()
      return requests
    }

    for (const locale of [
      { language: 'de', marks: marksDe, status: 'Verrechnet' },
      { language: 'en', marks: workshopEn.orders.list.filterMarks, status: 'Invoiced' },
    ]) {
      test(`an INVOICED donut segment shows a removable status mark (${locale.language})`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), locale.language)
        await clickSegment(page, 'INVOICED')
        const statusMark = mark(page, 'status')
        await expect(statusMark).toHaveText(locale.marks.status.replace('{{value}}', locale.status))
        await expect(page.getByText('WA-9').first()).toBeVisible()
        await attach(page, testInfo, `aut-2869-segment-invoiced-mark-${locale.language}-1280`)
        await statusMark.click()
        await expect(page).not.toHaveURL(/filter_status/)
        await expect(statusMark).toHaveCount(0)
        await expect(orderChip(page, 'open')).toHaveAttribute('aria-pressed', 'true')
        expect(problems).toEqual([])
      })
    }

    test('a COMPLETED donut segment presses "done, not invoiced" instead of a mark', async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await clickSegment(page, 'COMPLETED')
      await expect(orderChip(page, 'ready')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('workshop-order-filter-marks')).toHaveCount(0)
      await attach(page, testInfo, 'aut-2869-segment-completed-chip-de-1280')
      expect(problems).toEqual([])
    })

    const STORED = [
      { name: 'Zu verrechnen', href: '/workshop/orders?filter_statuses=COMPLETED', chip: 'ready', shot: 'completed' },
      {
        name: 'Heute in der Halle',
        href: '/workshop/orders?filter_statuses=SCHEDULED,INTAKE,IN_PROGRESS&filter_scheduled_from=today&filter_scheduled_before=tomorrow',
        chip: 'today',
        shot: 'today',
      },
    ]
    for (const stored of STORED) {
      test(`a stored filter_statuses widget (${stored.shot}) still loads and presses its chip`, async ({ page }, testInfo) => {
        const problems = trackProblems(page)
        const widget = { ...storedReadyWidget, name: stored.name, href: stored.href }
        const { list } = await mockDashboard(page, { store: { defaultsOffered: true, widgets: [widget] } })
        await page.goto('/dashboard')
        await widgetsLoaded(page)
        await widgetTitle(page, stored.name).click()
        await expect(orderChip(page, stored.chip)).toHaveAttribute('aria-pressed', 'true')
        expect(list.at(-1)?.searchParams.get('statuses')).toBe(new URL(stored.href, 'http://localhost').searchParams.get('filter_statuses'))
        await attach(page, testInfo, `aut-2869-stored-${stored.shot}-chip-de-1280`)
        expect(problems).toEqual([])
      })
    }

    test('a mark stays next to the empty state and next to the list error', async ({ page }, testInfo) => {
      const requests = await mockDashboard(page, { orders: [] })
      // A status without its own view tab: CANCELLED presses "Storniert" (AUT-4028).
      await page.goto('/workshop/orders?filter_status=INVOICED')
      await expect(mark(page, 'status')).toBeVisible()
      await expect(page.getByText(DE_COMMON.dataTable.noResults)).toBeVisible()
      await attach(page, testInfo, 'aut-2869-mark-empty-list-de-1280')

      requests.failList = true
      await page.reload()
      await expect(mark(page, 'status')).toBeVisible()
      await expect(page.getByRole('alert').first()).toBeVisible()
      await attach(page, testInfo, 'aut-2869-mark-list-error-de-1280')
    })
  })
})

test.describe('AUT-2855: adding a widget from the picker is visible', () => {
  const stored = (id: string, index: number): StoredWidget => ({ id, name: `Aufträge ${index}`, sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'list', createdAt: `2026-10-01T00:00:0${index}.000Z` })
  const FILLED = { defaultsOffered: true, widgets: [1, 2, 3, 4, 5, 6].map((index) => stored(`seed-${index}`, index)) }
  const addedToast = (page: Page) => page.locator('[data-sonner-toast]').filter({ hasText: DE_COMMON.dashboard.widgetAddedToast })
  const customerCards = (page: Page) => page.locator('.dashboard-widgets-grid').getByRole('group', { name: 'Kunden', exact: true })

  /** Cmd+K "Widget hinzufügen" on the dashboard, as in the ticket. */
  async function openPicker(page: Page) {
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option', { name: new RegExp(workshopDe.dashboard.addWidget) }).click()
    await expect(page.getByRole('dialog', { name: workshopDe.dashboard.pickSourceTitle })).toBeVisible()
  }

  const pickCustomers = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Kunden', exact: true }).click()
  /** The picker row of "Kunden": the seeded order lists carry their own hint on another row. */
  const customerChoice = (page: Page) => page.getByRole('dialog').getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Kunden', exact: true }) })

  async function openFilledDashboard(page: Page) {
    await mockDashboard(page, { store: FILLED })
    await page.goto('/dashboard')
    await widgetsLoaded(page)
  }

  for (const width of [1280, 375]) {
    test(`WHEN a widget is added by Cmd+K THEN it is in view with focus and the toast offers Bearbeiten at ${width}px`, async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await page.setViewportSize({ width, height: 800 })
      await openFilledDashboard(page)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      await openPicker(page)
      await pickCustomers(page)

      await expect(customerCards(page)).toBeFocused()
      await expect(customerCards(page)).toBeInViewport()
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
      const edit = addedToast(page).getByRole('button', { name: DE_COMMON.dashboard.editWidget })
      await expect(edit).toBeVisible()
      // Sonner slides the toast in: wait until it rests, so the screenshot shows it readable.
      await expect(addedToast(page)).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
      await expect(addedToast(page)).toHaveCSS('opacity', '1')
      // `toBeInViewport` ignores overlays: the toast must not lie on any part of the new card.
      const { toast: toastBox, card: cardBox } = await settledBoxes(page, { toast: addedToast(page), card: customerCards(page) })
      const apart =
        toastBox.y + toastBox.height <= cardBox.y || cardBox.y + cardBox.height <= toastBox.y ||
        toastBox.x + toastBox.width <= cardBox.x || cardBox.x + cardBox.width <= toastBox.x
      expect(apart, JSON.stringify({ toastBox, cardBox })).toBe(true)
      await attach(page, testInfo, `aut-2855-widget-added-focused-toast-de-${width}`)

      await edit.click()
      const dialog = page.getByRole('dialog', { name: DE_COMMON.dashboard.editWidgetTitle })
      await expect(dialog.getByLabel(DE_COMMON.dashboard.widgetName)).toHaveValue('Kunden')
      await attach(page, testInfo, `aut-2855-toast-edit-dialog-de-${width}`)
      await dialog.getByLabel(DE_COMMON.dashboard.widgetName).fill('Stammkunden')
      await dialog.getByRole('button', { name: DE_COMMON.dashboard.saveWidget }).click()
      await expect(page.getByRole('group', { name: 'Stammkunden', exact: true })).toBeVisible()
      expect(problems).toEqual([])
    })

    test(`WHEN the same source exists THEN the picker says so and removal tells the two apart at ${width}px`, async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await page.setViewportSize({ width, height: 800 })
      await openFilledDashboard(page)
      await openPicker(page)
      await expect(customerChoice(page).getByText(DE_COMMON.dashboard.widgetDuplicateHint)).toHaveCount(0)
      await pickCustomers(page)
      await expect(customerCards(page)).toBeFocused()

      await openPicker(page)
      const choice = customerChoice(page)
      await expect(choice.getByText(DE_COMMON.dashboard.widgetDuplicateHint)).toBeVisible()
      await choice.getByRole('link').scrollIntoViewIfNeeded()
      await expect.poll(heightOf(choice.getByRole('link'))).toBeGreaterThanOrEqual(44)
      await attach(page, testInfo, `aut-2855-picker-duplicate-hint-de-${width}`)

      // The link of the hint shows the widget that is already there.
      await page.evaluate(() => window.scrollTo(0, 0))
      await choice.getByRole('link', { name: DE_COMMON.dashboard.widgetDuplicateLink }).click()
      await expect(customerCards(page)).toBeFocused()
      await expect(customerCards(page)).toBeInViewport()

      await openPicker(page)
      await pickCustomers(page)
      const position = (value: number) => DE_COMMON.dashboard.widgetPositionName.replace('{{name}}', 'Kunden').replace('{{position}}', String(value))
      for (const value of [7, 8]) {
        await expect(page.getByRole('button', { name: DE_COMMON.dashboard.removeWidgetAria.replace('{{name}}', position(value)) })).toBeVisible()
      }
      await page.keyboard.press('ControlOrMeta+k')
      await page.keyboard.type(DE_COMMON.dashboard.removeWidgetAction)
      await page.getByRole('option', { name: DE_COMMON.dashboard.removeWidgetAction, exact: true }).click()
      await expect(page.getByRole('option', { name: position(7) })).toBeVisible()
      await expect(page.getByRole('option', { name: position(8) })).toBeVisible()
      await attach(page, testInfo, `aut-2855-remove-same-names-by-position-de-${width}`)
      expect(problems).toEqual([])
    })
  }

  test('WHEN saving the new widget fails THEN only the error remains, no success toast and no card', async ({ page }, testInfo) => {
    await openFilledDashboard(page)
    await page.route(/.*\/api\/dashboard-widgets(\?.*)?$/, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ statusCode: 500, message: 'Internal Server Error' }) })
        : route.fallback(),
    )
    await openPicker(page)
    await pickCustomers(page)

    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
    await expect(addedToast(page)).toHaveCount(0)
    await expect(customerCards(page)).toHaveCount(0)
    await attach(page, testInfo, 'aut-2855-widget-save-failed-de-desktop')
  })

  test('WHEN the first widget is added to an empty dashboard THEN it has the focus', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    await mockDashboard(page)
    await seedEmptyDashboard(page)
    await page.goto('/dashboard')

    await page.getByRole('button', { name: workshopDe.dashboard.addWidget }).click()
    await pickCustomers(page)

    await expect(customerCards(page)).toBeFocused()
    await expect(addedToast(page)).toBeVisible()
    await attach(page, testInfo, 'aut-2855-first-widget-focused-de-desktop')
    expect(problems).toEqual([])
  })
})
