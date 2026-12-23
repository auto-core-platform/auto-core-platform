import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockGewaehrleistungDueRow } from './utils/gewaehrleistung-due-rows'
import { addLocalDays, formatLocalDateInZone, zonedWallClockToUtc } from '../src/lib/format/timezone'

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

const ORDER_ROWS = [
  { ...createMockWorkshopOrder({ id: 'o1', order_number: 'WA-1', status: 'SCHEDULED' }), scheduled_start_at: atVienna(0, 10) },
  { ...createMockWorkshopOrder({ id: 'o2', order_number: 'WA-2', status: 'IN_PROGRESS' }), scheduled_start_at: atVienna(0, 14) },
  { ...createMockWorkshopOrder({ id: 'o3', order_number: 'WA-3', status: 'COMPLETED' }), scheduled_start_at: atVienna(-1, 9) },
  { ...createMockWorkshopOrder({ id: 'o4', order_number: 'WA-4', status: 'SCHEDULED' }), scheduled_start_at: atVienna(-2, 9) },
]

/** AUT-2849: the API's pickup rule (finished or invoiced, not handed over). */
const readyForPickup = (row: { status: string; vehicle_handed_over_at?: string | null }) =>
  (row.status === 'COMPLETED' || row.status === 'INVOICED') && !row.vehicle_handed_over_at

/** Server-side filter of the order API: statuses, pickup and a half-open range on the scheduled start. */
function filterOrders(rows: typeof ORDER_ROWS, params: URLSearchParams) {
  const statuses = params.get('statuses')?.split(',')
  const from = params.get('scheduledFrom')
  const before = params.get('scheduledBefore')
  return rows.filter(
    (row) =>
      (!statuses || statuses.includes(row.status)) &&
      (params.get('readyForPickup') !== 'true' || readyForPickup(row)) &&
      (!from || row.scheduled_start_at >= from) &&
      (!before || row.scheduled_start_at < before),
  )
}

const GW_ROWS = [mockGewaehrleistungDueRow(0)]
const GW_DUE_PATH = '/api/vehicle-stock/gewaehrleistung-due'

/** Collects console errors, failed requests and error responses of the whole flow. */
function trackProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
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
  return { defaultsCalls, storedWidgetsServed: () => storedWidgetsServed }
}

/** Every other dashboard card answers with an empty, valid result (the cards are not under test here). */
async function mockDashboardRest(page: Page) {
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

async function mockDashboard(page: Page, { role, permissions, invoices = [], orders = ORDER_ROWS, store, finance = {} }: { role?: string; permissions?: string[]; invoices?: typeof INVOICE_ROWS; orders?: typeof ORDER_ROWS; store?: Parameters<typeof mockWidgetStore>[1]; finance?: FinanceMock } = {}) {
  if (role) await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
  if (permissions) await page.addInitScript((value) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(value)), permissions)
  await mockDashboardRest(page)
  const invoiceRequests = await mockCursorList(page, { path: '/api/sales/invoices', rows: invoices, filterRows: filterInvoices })
  const { defaultsCalls, storedWidgetsServed } = await mockWidgetStore(page, store)
  await mockCursorList(page, { path: GW_DUE_PATH, rows: GW_ROWS })
  // The filtered order list prefetches the detail of a row on hover/intent; unmocked it answers 502 and fails `problems`.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop\/orders\/[^/?]+(\?.*)?$/), (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()
    const row = orders.find((order) => order.id === id)
    return route.fulfill(row ? json(row) : { status: 404, contentType: 'application/json', body: '{}' })
  })
  const orderRequests = await mockCursorList(page, { path: '/api/workshop/orders', rows: orders, filterRows: filterOrders })
  const financeRequests = await mockFinance(page, invoices, finance)
  return Object.assign(orderRequests, { invoiceRequests, defaultsCalls, storedWidgetsServed, finance: financeRequests })
}

/** An empty dashboard whose defaults were already offered: the source picker is its primary action. */
async function seedEmptyDashboard(page: Page) {
  await page.addInitScript(([key]) => {
    window.localStorage.setItem(key, '[]')
    window.localStorage.setItem(`${key}:defaults`, '1')
  }, [WIDGET_STORAGE_KEY])
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-1260: role default widgets on the dashboard', () => {
  test('first visit shows Heute geplant, Fertig zur Abholung and Überfällig with numbers; click opens the filtered list', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    const requests = await mockDashboard(page)

    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    const card = (title: string) => grid.locator('> *').filter({ has: page.getByRole('button', { name: title, exact: true }) })
    await expect(card(TEMPLATES.workshopToday).getByText('2', { exact: true })).toBeVisible()
    await expect(card(TEMPLATES.workshopReady).getByText('1', { exact: true })).toBeVisible()
    await expect(card(TEMPLATES.workshopOverdue).getByText('1', { exact: true })).toBeVisible()
    await grid.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-role-defaults-de-desktop')

    // Leaving while another widget still loads cancels its read.
    await expect.poll(requests.storedWidgetsServed).toBe(true)
    await grid.getByRole('button', { name: TEMPLATES.workshopToday, exact: true }).click()
    await expect(page).toHaveURL(/\/workshop\/orders\?filter_statuses=SCHEDULED,INTAKE,IN_PROGRESS&filter_scheduled_from=today/)
    await expect(page.getByText('WA-1')).toBeVisible()
    await expect(page.getByText('WA-2')).toBeVisible()
    await expect(page.getByText('WA-3')).toHaveCount(0)
    await expect(page.getByText('WA-4')).toHaveCount(0)
    expect(requests.list.some((url) => url.searchParams.get('statuses') === 'SCHEDULED,INTAKE,IN_PROGRESS' && url.searchParams.has('scheduledBefore'))).toBe(true)
    await attach(page, testInfo, 'dashboard-today-link-filtered-list-de-desktop')
    expect(problems).toEqual([])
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

  for (const width of [1280, 375]) {
    test(`AUT-2339: a dashboard emptied on purpose stays empty in a fresh browser context at ${width}px`, async ({ page }, testInfo) => {
      const problems = trackProblems(page)
      await page.setViewportSize({ width, height: 800 })
      // Server state: templates were offered (on another device), then every widget was removed. This context has an empty localStorage.
      const { defaultsCalls } = await mockDashboard(page, { store: { defaultsOffered: true } })
      await page.goto('/dashboard')

      await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
      const add = page.getByRole('button', { name: workshopDe.dashboard.addWidget })
      await expect(add).toBeVisible()
      expect((await add.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await add.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `dashboard-emptied-stays-empty-de-${width}`)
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
      expect((await add.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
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
      await expect(chip).toHaveText(workshopDe.orders.list.quickFilters.pickup)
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

    await expect(readyCard(page).getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible()
    await expect(readyCard(page).getByText('0', { exact: true })).toHaveCount(0)
    await readyCard(page).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'aut-2849-widget-error-de-1280')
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
          await expect(page.getByRole('cell', { name: 'RE-1' })).toBeVisible()
          await expect(page.getByRole('cell', { name: 'RE-3' })).toHaveCount(0)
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
})
