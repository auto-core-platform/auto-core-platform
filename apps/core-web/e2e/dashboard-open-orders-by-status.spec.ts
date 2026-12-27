import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { DE_COMMON } from './helpers/de-common'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { mockSetupDone } from './utils/tenant-setup-mock'

/** AUT-2863: "Aufträge nach Status" counts open orders only, shows the numbers and works by keyboard. */
const WIDGET_STORAGE_KEY = 'acp:dashboard-widgets:e2e-test-user'
const TITLE = workshopDe.dashboard.templates.workshopByStatus

const order = (index: number, status: string) => createMockWorkshopOrder({ id: `o${index}`, order_number: `WA-${index}`, status })
const ROWS = ['SCHEDULED', 'INTAKE', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'INVOICED', 'INVOICED', 'CANCELLED'].map((status, index) => order(index + 1, status))

const filterOrders = (rows: typeof ROWS, params: URLSearchParams) => {
  const statuses = params.get('statuses')?.split(',')
  return statuses ? rows.filter((row) => statuses.includes(row.status)) : rows
}

/** The widget as members have it stored since before this change: the role default with the bare list link. */
const STORED_DEFAULT = {
  id: 'w-status',
  name: 'workshopByStatus',
  sourceKey: 'workshop-orders',
  sourceLabel: 'workshop-orders',
  href: '/workshop/orders',
  displayType: 'donut',
  groupByField: 'status',
  createdAt: '2026-10-01T00:00:00.000Z',
}

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openDashboard(page: Page, rows: typeof ROWS = ROWS) {
  await mockSetupDone(page)
  await page.addInitScript(([key]) => window.localStorage.setItem(`${key}:defaults`, '1'), [WIDGET_STORAGE_KEY])
  await page.route(/.*\/api\/dashboard-widgets(\?.*)?$/, (route) => route.fulfill(json({ data: [STORED_DEFAULT], defaultsOffered: true })))
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/workshop/resources']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  // The other dashboard cards are not under test: each gets an empty, valid answer.
  for (const path of ['/api/customers', '/api/vehicles', '/api/inventory', '/api/vehicles/pickerl-due', '/api/vehicle-stock/gewaehrleistung-due']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json({ data: [], meta: { total: 0 } })))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  for (const path of ['/api/reports/workshop-kpi-targets', '/api/reports/workshop-kpis']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(null)))
  }
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop\/orders\/[^/?]+(\?.*)?$/), (route) => route.fulfill(json(rows[0] ?? {})))
  const requests = await mockCursorList(page, { path: '/api/workshop/orders', rows, filterRows: filterOrders })
  await page.goto('/dashboard')
  return requests
}

const statusCard = (page: Page) =>
  page.locator('.dashboard-widgets-grid > *').filter({ has: page.getByRole('button', { name: TITLE, exact: true }) })

async function attachCard(page: Page, testInfo: TestInfo, name: string) {
  await statusCard(page).scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await statusCard(page).screenshot(), contentType: 'image/png' })
}

test.describe('AUT-2863: open orders by status', () => {
  test('WHEN the dashboard loads THEN only open orders are counted and each link reads status and count', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests = await openDashboard(page)

    const links = statusCard(page).getByRole('link')
    await expect(links).toHaveCount(4)
    for (const [index, name] of ['Geplant 2', 'Annahme 1', 'In Bearbeitung 1', 'Abgeschlossen 1'].entries()) {
      await expect(links.nth(index)).toHaveAccessibleName(name)
    }
    await expect(statusCard(page).getByText('Verrechnet')).toHaveCount(0)
    // The widget reads one page of 100; the other requests of the page are count probes.
    const widgetReads = requests.list.filter((url) => url.searchParams.get('pageSize') === '100')
    expect(widgetReads.map((url) => url.searchParams.get('statuses'))).toEqual(['SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED'])
    await attachCard(page, testInfo, 'open-orders-by-status-counts-de-1280')
    expect(errors).toEqual([])
  })

  test('WHEN a status is reached by Tab and opened with Enter THEN the list shows exactly the counted orders', async ({ page }, testInfo) => {
    await openDashboard(page)
    const link = statusCard(page).getByRole('link', { name: 'Geplant 2' })
    await expect(link).toBeVisible()

    await statusCard(page).getByRole('button', { name: TITLE, exact: true }).focus()
    for (let step = 0; step < 6 && !(await link.evaluate((element) => element === document.activeElement)); step += 1) {
      await page.keyboard.press('Tab')
    }
    await expect(link).toBeFocused()
    await attachCard(page, testInfo, 'open-orders-by-status-keyboard-focus-de-1280')
    await page.keyboard.press('Enter')

    await expect(page).toHaveURL(/\/workshop\/orders\?filter_status=SCHEDULED$/)
    await expect(page.getByText('WA-1', { exact: true })).toBeVisible()
    await expect(page.getByText('WA-3', { exact: true })).toBeVisible()
    await expect(page.getByText('WA-2', { exact: true })).toHaveCount(0)
    await testInfo.attach('open-orders-by-status-filtered-list-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN shown at 375px THEN the counts are visible and every link is at least 44px high', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openDashboard(page)

    const links = statusCard(page).getByRole('link')
    await expect(links).toHaveCount(4)
    for (const link of await links.all()) {
      await expect.poll(async () => (await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    await expect(links.first()).toContainText('2')
    await attachCard(page, testInfo, 'open-orders-by-status-counts-de-375')
  })

  test('WHEN no order is open THEN the card says there is no data', async ({ page }, testInfo) => {
    await openDashboard(page, [order(1, 'INVOICED')])

    await expect(statusCard(page).getByText(DE_COMMON.dashboard.noWidgetData)).toBeVisible()
    await expect(statusCard(page).getByRole('link')).toHaveCount(0)
    await attachCard(page, testInfo, 'open-orders-by-status-empty-de-1280')
  })

  test('WHEN the orders cannot be loaded THEN the card shows the error, not zero counts', async ({ page }, testInfo) => {
    await openDashboard(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
    await page.reload()

    await expect(statusCard(page).getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible()
    await expect(statusCard(page).getByRole('link')).toHaveCount(0)
    await attachCard(page, testInfo, 'open-orders-by-status-error-de-1280')
  })
})
