import { mockSetupStatus } from './utils/tenant-setup-mock'
import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import { DE_COMMON } from './helpers/de-common'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-1256: dashboard widgets live on the server per user and tenant, so a widget set up on the PC is there on the
 * tablet. All API calls are mocked; one in-memory "server" is shared by every browser context of a test.
 */

const WIDGETS_ROUTE = /.*\/api\/dashboard-widgets(\/[^/?]+)?(\?.*)?$/
const IMPORT_ROUTE = AutoCorePage.apiRouteMatcher('/api/dashboard-widgets/import')
const WIDGET_NAME = 'Stammkunden Werkstatt'

type StoredWidget = Record<string, unknown> & { id: string; name: string }

type WidgetServer = {
  widgets: StoredWidget[]
  requests: Array<{ method: string; path: string; body: unknown }>
  failLists: number
  /** When set, every create is refused with this answer. */
  createError?: { status: number; body: unknown }
}

function json(body: unknown, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

function createServer(initial: StoredWidget[] = []): WidgetServer {
  return { widgets: [...initial], requests: [], failLists: 0 }
}

async function attachServer(context: BrowserContext, server: WidgetServer) {
  await context.route(WIDGETS_ROUTE, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const body = request.postData() ? request.postDataJSON() : undefined
    server.requests.push({ method: request.method(), path, body })
    if (request.method() === 'POST' && server.createError) {
      await route.fulfill(json(server.createError.body, server.createError.status))
    } else if (request.method() === 'POST') {
      const created = { ...body, createdAt: '2026-12-01T10:00:00.000Z' } as StoredWidget
      server.widgets = [created, ...server.widgets]
      await route.fulfill(json(created, 201))
    } else if (request.method() === 'DELETE') {
      const id = decodeURIComponent(path.split('/').pop() ?? '')
      server.widgets = server.widgets.filter((widget) => widget.id !== id)
      await route.fulfill({ status: 204 })
    } else if (server.failLists > 0) {
      server.failLists -= 1
      await route.fulfill(json({ statusCode: 500, message: 'Internal Server Error' }, 500))
    } else {
      await route.fulfill(json({ data: server.widgets }))
    }
  })
  // Routes registered later win, so the import route must come after the generic widgets route.
  await context.route(IMPORT_ROUTE, async (route) => {
    const body = route.request().postDataJSON() as { widgets: Array<Record<string, unknown>> }
    server.requests.push({ method: 'POST', path: '/import', body })
    const imported = body.widgets.map((widget, index) => ({ ...widget, id: `imported-${index}` }) as StoredWidget)
    server.widgets = [...imported, ...server.widgets]
    await route.fulfill(json({ imported: imported.length, skipped: 0 }))
  })
  await context.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  // The other dashboard tiles and the shell call these endpoints; answer them so the flows have no unrelated errors.
  await context.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) =>
    route.fulfill(json({ count: 0, isCapped: false })),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await context.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/gewaehrleistung-due'), (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 25, pageCount: 0 } })))
  await context.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill(json(null)))
  await context.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)))
  await context.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ mechanics: [], bays: [] })),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill(json({ count: 0, isCapped: false })),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill(
      json(
        createMockListResponse([
          createMockCustomer({ id: 'cust-klaus', first_name: 'Klaus', last_name: 'Kombi', email: 'klaus@logistik.at' }),
        ]),
      ),
    ),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/tenant-setup/status'), (route) =>
    route.fulfill(json(mockSetupStatus())),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await context.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
}

async function openContext(browser: Browser, testInfo: TestInfo, server: WidgetServer, width: number, height: number) {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width, height },
    locale: 'de-AT',
  })
  await attachServer(context, server)
  const page = await context.newPage()
  await mockScopeContextHandshake(page)
  // These flows test the storage itself, not the AUT-1260 role defaults: mark them as already offered.
  await page.addInitScript(() => window.localStorage.setItem('acp:dashboard-widgets:e2e-test-user:defaults', '1'))
  return { context, page, errors: trackErrors(page) }
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

const storedWidgetKeys = (page: Page) =>
  page.evaluate(() =>
    Object.keys(window.localStorage).filter((key) => key.startsWith('acp:dashboard-widgets:') && !key.endsWith(':defaults')),
  )

test.describe('Dashboard widgets live on the server (AUT-1256)', () => {
  test('WHEN a widget is added on the PC THEN the tablet with empty browser storage shows it without setup', async ({ browser }, testInfo) => {
    const server = createServer()
    const pc = await openContext(browser, testInfo, server, 1280, 800)

    await test.step('PC adds the widget from the customer list', async () => {
      await pc.page.goto('/customers?search=klaus')
      await pc.page.getByRole('button', { name: DE_COMMON.dashboard.addToDashboard, exact: true }).click()
      const dialog = pc.page.getByRole('dialog')
      await dialog.getByLabel(DE_COMMON.dashboard.widgetName).fill(WIDGET_NAME)
      // The accepted widget refreshes the list: leaving the page before that would abort the request.
      const refreshed = pc.page.waitForResponse(
        (response) => response.request().method() === 'GET' && response.url().endsWith('/api/dashboard-widgets') && server.widgets.length > 0,
      )
      await dialog.getByRole('button', { name: DE_COMMON.dashboard.addToDashboard, exact: true }).click()
      await (await refreshed).finished()
      await expect.poll(() => server.widgets.map((widget) => widget.name)).toEqual([WIDGET_NAME])

      await pc.page.goto('/dashboard')
      await expect(pc.page.getByText(WIDGET_NAME)).toBeVisible()
      expect(pc.errors).toEqual([])
      await attachScreenshot(pc.page, testInfo, 'aut-1256-dashboard-pc-widget-added-de-1280')
    })

    const tablet = await openContext(browser, testInfo, server, 768, 1024)
    await test.step('tablet with empty storage shows the widget without setup', async () => {
      await tablet.page.goto('/dashboard')
      await expect(tablet.page.getByText(WIDGET_NAME)).toBeVisible()
      expect(await storedWidgetKeys(tablet.page)).toEqual([])
      expect(tablet.errors).toEqual([])
      await attachScreenshot(tablet.page, testInfo, 'aut-1256-dashboard-tablet-widget-from-pc-de-768')

      const post = server.requests.find((request) => request.method === 'POST' && request.path === '/api/dashboard-widgets')
      expect(post?.body).toMatchObject({ name: WIDGET_NAME, sourceKey: 'customers', displayType: 'list' })
      // The tablet only reads: setting up the widget once is enough.
      expect(server.requests.filter((request) => request.method === 'POST')).toHaveLength(1)
    })

    await test.step('WHEN the widget is removed on the PC THEN the tablet shows the empty state after reload', async () => {
      await pc.page.getByRole('button', { name: DE_COMMON.dashboard.removeWidgetAria.replace('{{name}}', WIDGET_NAME) }).click()
      await expect(pc.page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
      await tablet.page.reload()

      await expect(tablet.page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
      expect([...pc.errors, ...tablet.errors]).toEqual([])
      await attachScreenshot(tablet.page, testInfo, 'aut-1256-dashboard-tablet-widget-removed-de-768')
    })
    await pc.context.close()
    await tablet.context.close()
  })
})

const LIMIT = 30
const LIMIT_REASON = DE_COMMON.dashboard.widgetLimitReached.replace('{{current}}', `${LIMIT}`).replace('{{max}}', `${LIMIT}`)

function storedWidgets(count: number): StoredWidget[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `w${index}`,
    name: `Widget ${index + 1}`,
    sourceKey: 'customers',
    sourceLabel: 'Kunden',
    href: '/customers',
    displayType: 'list',
    createdAt: '2026-12-01T10:00:00.000Z',
  }))
}

async function openAddDialog(page: Page) {
  await page.goto('/customers?search=klaus')
  await page.getByRole('button', { name: DE_COMMON.dashboard.addToDashboard, exact: true }).click()
  return page.getByRole('dialog')
}

test.describe('Widget limit and refused saves (AUT-2856)', () => {
  test('WHEN the dashboard holds 30 widgets THEN the dialog names the limit and links to the dashboard', async ({ browser }, testInfo) => {
    for (const [width, height] of [[375, 812], [1280, 800]] as const) {
      const server = createServer(storedWidgets(LIMIT))
      const { context, page, errors } = await openContext(browser, testInfo, server, width, height)
      const dialog = await openAddDialog(page)

      await expect(dialog.getByText(LIMIT_REASON)).toBeVisible()
      await expect(dialog.getByRole('button', { name: DE_COMMON.dashboard.addToDashboard, exact: true })).toBeDisabled()
      await expect(dialog.getByRole('link', { name: DE_COMMON.dashboard.widgetDuplicateLink })).toHaveAttribute('href', '/dashboard')
      expect(errors).toEqual([])
      await attachScreenshot(page, testInfo, `aut-2856-widget-limit-dialog-de-${width}`)
      await context.close()
    }
  })

  const refusals = [
    { status: 422, body: { statusCode: 422, code: 'DASHBOARD_WIDGET_LIMIT' }, message: 'Maximale Anzahl an Dashboard-Widgets erreicht.' },
    { status: 500, body: { statusCode: 500 }, message: 'Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut.' },
  ]
  for (const { status, body, message } of refusals) {
    test(`WHEN the server refuses the widget with ${status} THEN only the error shows and the dialog keeps its input`, async ({ browser }, testInfo) => {
      const server = createServer(storedWidgets(LIMIT - 1))
      server.createError = { status, body }
      const { context, page } = await openContext(browser, testInfo, server, 375, 812)
      const dialog = await openAddDialog(page)
      await dialog.getByLabel(DE_COMMON.dashboard.widgetName).fill(WIDGET_NAME)
      await dialog.getByRole('button', { name: DE_COMMON.dashboard.addToDashboard, exact: true }).click()

      await expect(page.getByText(message)).toBeVisible()
      await expect(page.getByText(DE_COMMON.dashboard.widgetAdded)).toHaveCount(0)
      await expect(dialog.getByLabel(DE_COMMON.dashboard.widgetName)).toHaveValue(WIDGET_NAME)
      // The toast slides in: capture it once fully shown.
      await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
      await expect(page.locator('[data-sonner-toast]')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
      await attachScreenshot(page, testInfo, `aut-2856-widget-refused-${status}-de-375`)
      await context.close()
    })
  }
})
