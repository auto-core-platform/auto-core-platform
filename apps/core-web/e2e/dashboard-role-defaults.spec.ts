import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import workshopEn from '../../../locales/en/workshop.json' with { type: 'json' }
import { DE_SHELL } from './helpers/de-shell'
import { expectPaletteActions, openPalette } from './utils/palette'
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

/** Server-side filter of the order API: statuses and a half-open range on the scheduled start. */
function filterOrders(rows: typeof ORDER_ROWS, params: URLSearchParams) {
  const statuses = params.get('statuses')?.split(',')
  const from = params.get('scheduledFrom')
  const before = params.get('scheduledBefore')
  return rows.filter(
    (row) =>
      (!statuses || statuses.includes(row.status)) &&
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

async function mockDashboard(page: Page, { role, permissions, invoices = [], store }: { role?: string; permissions?: string[]; invoices?: typeof INVOICE_ROWS; store?: Parameters<typeof mockWidgetStore>[1] } = {}) {
  if (role) await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
  if (permissions) await page.addInitScript((value) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(value)), permissions)
  await mockDashboardRest(page)
  const invoiceRequests = await mockCursorList(page, { path: '/api/sales/invoices', rows: invoices, filterRows: filterInvoices })
  const { defaultsCalls, replaceCalls, storedWidgetsServed } = await mockWidgetStore(page, store)
  await mockCursorList(page, { path: GW_DUE_PATH, rows: GW_ROWS })
  // The filtered order list prefetches the detail of a row on hover/intent; unmocked it answers 502 and fails `problems`.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop\/orders\/[^/?]+(\?.*)?$/), (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()
    const row = ORDER_ROWS.find((order) => order.id === id)
    return route.fulfill(row ? json(row) : { status: 404, contentType: 'application/json', body: '{}' })
  })
  const orderRequests = await mockCursorList(page, { path: '/api/workshop/orders', rows: ORDER_ROWS, filterRows: filterOrders })
  return Object.assign(orderRequests, { invoiceRequests, defaultsCalls, replaceCalls, storedWidgetsServed })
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
      expect((await add.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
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
      // The API filters and counts: one bounded cursor page per widget, never the unpaged list.
      const { invoiceRequests } = requests
      expect(invoiceRequests.list.every((url) => url.searchParams.get('pagination') === 'cursor' && url.searchParams.has('status'))).toBe(true)
      expect(invoiceRequests.count.some((url) => url.searchParams.get('status') === 'OVERDUE')).toBe(true)
      await grid.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'dashboard-accounting-finance-widgets-de-desktop')
      await expect.poll(requests.storedWidgetsServed).toBe(true)

      await grid.getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true }).click()
      await expect(page).toHaveURL(/\/sales\/invoices\?filter_status=OVERDUE/)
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
})
