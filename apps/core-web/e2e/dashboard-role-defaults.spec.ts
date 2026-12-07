import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'

/**
 * AUT-1260: a first-time user sees role defaults with real numbers; each links to the filtered order list; the empty
 * state offers "Widget hinzufügen". All API calls are mocked; any console error, failed request or response >= 400
 * fails the test.
 */

const WIDGET_STORAGE_KEY = 'acp:dashboard-widgets:e2e-test-user'
const TEMPLATES = workshopDe.dashboard.templates

const atLocal = (dayOffset: number, hour: number) => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour).toISOString()
}

const ORDER_ROWS = [
  { ...createMockWorkshopOrder({ id: 'o1', order_number: 'WA-1', status: 'SCHEDULED' }), scheduled_start_at: atLocal(0, 10) },
  { ...createMockWorkshopOrder({ id: 'o2', order_number: 'WA-2', status: 'IN_PROGRESS' }), scheduled_start_at: atLocal(0, 14) },
  { ...createMockWorkshopOrder({ id: 'o3', order_number: 'WA-3', status: 'COMPLETED' }), scheduled_start_at: atLocal(-1, 9) },
  { ...createMockWorkshopOrder({ id: 'o4', order_number: 'WA-4', status: 'SCHEDULED' }), scheduled_start_at: atLocal(-2, 9) },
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

type StoredWidget = Record<string, unknown> & { id: string; createdAt: string }

/**
 * In-memory widget server (AUT-1256): the defaults are added through POST /api/dashboard-widgets, so the mock must
 * keep them and serve them back on the refetch, ordered like the real API (createdAt desc, id asc).
 */
async function mockWidgetStore(page: Page) {
  let stored: StoredWidget[] = []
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
    if (request.method() === 'POST') {
      const created = { ...request.postDataJSON(), createdAt: new Date().toISOString() } as StoredWidget
      stored = [created, ...stored]
      await route.fulfill({ ...json(created), status: 201 })
      return
    }
    const data = [...stored].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    await route.fulfill(json({ data }))
  })
}

/** Every other dashboard card answers with an empty, valid result (the cards are not under test here). */
async function mockDashboardRest(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0 } })),
  )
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

async function mockDashboard(page: Page) {
  await mockDashboardRest(page)
  await mockWidgetStore(page)
  return mockCursorList(page, { path: '/api/workshop/orders', rows: ORDER_ROWS, filterRows: filterOrders })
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

  test('defaults are usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockDashboard(page)
    await page.goto('/dashboard')

    const title = page.locator('.dashboard-widgets-grid').getByRole('button', { name: TEMPLATES.workshopToday, exact: true })
    await expect(title).toBeVisible()
    expect((await title.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await title.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-role-defaults-de-375')
  })

  test('empty dashboard offers Widget hinzufügen and adds a source without leaving the page', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    await mockDashboard(page)
    await page.addInitScript(([key]) => {
      window.localStorage.setItem(key, '[]')
      window.localStorage.setItem(`${key}:defaults`, '1')
    }, [WIDGET_STORAGE_KEY])

    await page.goto('/dashboard')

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

  test('an existing user with a stored empty list and no marker gets the defaults once', async ({ page }) => {
    await mockDashboard(page)
    // Runs on every navigation, so it seeds the old stored value only once per tab (a reload keeps what the app wrote).
    await page.addInitScript(([key]) => {
      if (window.sessionStorage.getItem('seeded-old-value')) return
      window.sessionStorage.setItem('seeded-old-value', '1')
      window.localStorage.setItem(key, '[]')
    }, [WIDGET_STORAGE_KEY])

    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    await expect(grid.getByRole('button', { name: TEMPLATES.workshopToday, exact: true })).toBeVisible()
    await page.reload()
    await expect(grid.getByRole('button', { name: TEMPLATES.workshopToday, exact: true })).toHaveCount(1)
  })

  test('Cmd+K offers Widget hinzufügen on the dashboard', async ({ page }, testInfo) => {
    await mockDashboard(page)
    await page.addInitScript(([key]) => {
      window.localStorage.setItem(key, '[]')
      window.localStorage.setItem(`${key}:defaults`, '1')
    }, [WIDGET_STORAGE_KEY])
    await page.goto('/dashboard')
    await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()

    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option', { name: new RegExp(workshopDe.dashboard.addWidget) }).click()
    await expect(page.getByRole('dialog', { name: workshopDe.dashboard.pickSourceTitle })).toBeVisible()
    await attach(page, testInfo, 'dashboard-cmdk-add-widget-de-desktop')
  })

  test('a failing order request shows the widget error state, not a fake zero', async ({ page }, testInfo) => {
    await mockDashboardRest(page)
    await mockWidgetStore(page)
    const requests = await mockCursorList(page, { path: '/api/workshop/orders', rows: ORDER_ROWS, filterRows: filterOrders })
    requests.failList = true
    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    await expect(grid.getByText(DE_COMMON.dashboard.loadWidgetFailed).first()).toBeVisible()
    await grid.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-role-defaults-error-de-desktop')
  })
})
