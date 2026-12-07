import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import { DE_COMMON } from './helpers/de-common'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'

/**
 * AUT-1256: dashboard widgets live on the server per user and tenant, so a widget set up on the PC is there on the
 * tablet. All API calls are mocked; one in-memory "server" is shared by every browser context of a test.
 */

const WIDGETS_ROUTE = /.*\/api\/dashboard-widgets(\/[^/?]+)?(\?.*)?$/
const IMPORT_ROUTE = AutoCorePage.apiRouteMatcher('/api/dashboard-widgets/import')
const LEGACY_STORAGE_KEY = 'acp:dashboard-widgets:e2e-test-user'
const WIDGET_NAME = 'Stammkunden Werkstatt'

type StoredWidget = Record<string, unknown> & { id: string; name: string }

type WidgetServer = {
  widgets: StoredWidget[]
  requests: Array<{ method: string; path: string; body: unknown }>
  failLists: number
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
    if (request.method() === 'POST') {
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
  await context.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill(
      json(
        createMockListResponse([
          createMockCustomer({ id: 'cust-klaus', first_name: 'Klaus', last_name: 'Kombi', email: 'klaus@logistik.at' }),
        ]),
      ),
    ),
  )
}

async function openContext(browser: Browser, testInfo: TestInfo, server: WidgetServer, width: number, height: number) {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width, height },
    locale: 'de-AT',
  })
  await attachServer(context, server)
  return { context, page: await context.newPage() }
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const storedWidgetKeys = (page: Page) =>
  page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith('acp:dashboard-widgets:')))

test.describe('Dashboard widgets live on the server (AUT-1256)', () => {
  test('WHEN a widget is added on the PC THEN the tablet with empty browser storage shows it without setup', async ({ browser }, testInfo) => {
    const server = createServer()
    const pc = await openContext(browser, testInfo, server, 1280, 800)

    await pc.page.goto('/customers?search=klaus')
    await pc.page.getByRole('button', { name: DE_COMMON.dashboard.addToDashboard, exact: true }).click()
    const dialog = pc.page.getByRole('dialog')
    await dialog.getByLabel(DE_COMMON.dashboard.widgetName).fill(WIDGET_NAME)
    await dialog.getByRole('button', { name: DE_COMMON.dashboard.addToDashboard, exact: true }).click()
    await expect.poll(() => server.widgets.map((widget) => widget.name)).toEqual([WIDGET_NAME])

    await pc.page.goto('/dashboard')
    await expect(pc.page.getByText(WIDGET_NAME)).toBeVisible()
    await attachScreenshot(pc.page, testInfo, 'aut-1256-dashboard-pc-widget-added-de-1280')

    const tablet = await openContext(browser, testInfo, server, 768, 1024)
    await tablet.page.goto('/dashboard')
    await expect(tablet.page.getByText(WIDGET_NAME)).toBeVisible()
    expect(await storedWidgetKeys(tablet.page)).toEqual([])
    await attachScreenshot(tablet.page, testInfo, 'aut-1256-dashboard-tablet-widget-from-pc-de-768')

    const post = server.requests.find((request) => request.method === 'POST' && request.path === '/api/dashboard-widgets')
    expect(post?.body).toMatchObject({ name: WIDGET_NAME, sourceKey: 'customers', displayType: 'list' })
    await pc.context.close()
    await tablet.context.close()
  })

  test('WHEN a widget is removed on one device THEN it is gone on the other after reload', async ({ browser }, testInfo) => {
    const server = createServer([
      { id: 'w-1', name: WIDGET_NAME, sourceKey: 'customers', sourceLabel: 'Kunden', href: '/customers', displayType: 'list', createdAt: '2026-12-01T10:00:00.000Z' },
    ])
    const pc = await openContext(browser, testInfo, server, 1280, 800)
    const tablet = await openContext(browser, testInfo, server, 768, 1024)
    await pc.page.goto('/dashboard')
    await tablet.page.goto('/dashboard')
    await expect(tablet.page.getByText(WIDGET_NAME)).toBeVisible()

    await pc.page.getByRole('button', { name: DE_COMMON.dashboard.removeWidgetAria.replace('{{name}}', WIDGET_NAME) }).click()
    await expect(pc.page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
    await tablet.page.reload()

    await expect(tablet.page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
    await attachScreenshot(tablet.page, testInfo, 'aut-1256-dashboard-tablet-widget-removed-de-768')
    await pc.context.close()
    await tablet.context.close()
  })

  test('WHEN the account has no widgets in this tenant THEN the empty state shows at 375px', async ({ browser }, testInfo) => {
    const phone = await openContext(browser, testInfo, createServer(), 375, 812)

    await phone.page.goto('/dashboard')

    await expect(phone.page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
    await attachScreenshot(phone.page, testInfo, 'aut-1256-dashboard-empty-de-375')
    await phone.context.close()
  })

  test('WHEN loading the widgets fails THEN an error with a 44px retry shows and retry loads them', async ({ browser }, testInfo) => {
    const server = createServer([
      { id: 'w-1', name: WIDGET_NAME, sourceKey: 'customers', sourceLabel: 'Kunden', href: '/customers', displayType: 'list', createdAt: '2026-12-01T10:00:00.000Z' },
    ])
    // The app retries a failed read once before it shows the error.
    server.failLists = 2
    const phone = await openContext(browser, testInfo, server, 375, 812)

    await phone.page.goto('/dashboard')

    const failure = phone.page.getByRole('alert').filter({ hasText: DE_COMMON.dashboard.widgetsLoadFailed })
    await expect(failure).toBeVisible()
    const retry = failure.locator('..').getByRole('button', { name: DE_COMMON.dashboard.retry })
    expect((await retry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await attachScreenshot(phone.page, testInfo, 'aut-1256-dashboard-load-error-de-375')

    await retry.click()
    await expect(phone.page.getByText(WIDGET_NAME)).toBeVisible()
    await attachScreenshot(phone.page, testInfo, 'aut-1256-dashboard-load-retry-ok-de-375')
    await phone.context.close()
  })

  test('WHEN this browser still holds widgets from before THEN they are taken over once and the local copy is removed', async ({ browser }, testInfo) => {
    const server = createServer()
    const pc = await openContext(browser, testInfo, server, 1280, 800)
    await pc.page.addInitScript(
      ([key, value]) => {
        if (!window.sessionStorage.getItem('aut-1256-seeded')) {
          window.localStorage.setItem(key, value)
          window.sessionStorage.setItem('aut-1256-seeded', 'true')
        }
      },
      [
        LEGACY_STORAGE_KEY,
        JSON.stringify([
          { id: 'old-1', name: 'Altes Widget', sourceKey: 'customers', sourceLabel: 'Kunden', href: '/customers', displayType: 'list', createdAt: '2026-10-01T10:00:00.000Z' },
        ]),
      ],
    )

    await pc.page.goto('/dashboard')

    await expect(pc.page.getByText('Altes Widget')).toBeVisible()
    expect(await storedWidgetKeys(pc.page)).toEqual([])
    const imports = server.requests.filter((request) => request.path === '/import')
    expect(imports).toHaveLength(1)
    expect(imports[0].body).toMatchObject({ widgets: [{ name: 'Altes Widget', createdAt: '2026-10-01T10:00:00.000Z' }] })
    await attachScreenshot(pc.page, testInfo, 'aut-1256-dashboard-legacy-import-de-1280')
    await pc.context.close()
  })
})
