import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-2238: a read that never gets an answer ends in an error state with "Erneut versuchen" after the client
 * timeout (20 s) instead of an endless skeleton. All API calls are mocked; the hanging route never fulfils.
 */
test.describe.configure({ timeout: 90_000 })

const SITE = { id: 'site-main', code: 'MAIN', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Default Workshop' }
const WIDGET = {
  id: 'widget-timeout-1',
  name: 'Lager Widget',
  sourceKey: 'inventory',
  sourceLabel: 'Inventory',
  href: '/inventory?search=',
  displayType: 'list',
  createdAt: '2026-01-01T00:00:00Z',
}
const KPI_ROW = {
  key: 'm1', period: 'x', mechanic_id: 'm1', mechanic_name: 'Müller', mechanic_inactive: false, available_hours: '100.00',
  clocked_hours: '80.00', sold_hours: '90.00', labor_net_revenue: '1000.00', parts_net_revenue: '100.00',
  utilisation_percent: '83.30', productivity_percent: '90.00', closed_orders: 3, average_net_revenue_per_order: '100.00',
  open_labor_entry_count: 0,
}
const KPI_REPORT = {
  data: [KPI_ROW],
  totals: { ...KPI_ROW, key: 'total', mechanic_id: null, mechanic_name: null },
  meta: { from: '2026-11-01', to: '2026-11-30', effective_to: '2026-11-30', timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
  parts_turnover: { issued_cost: '0.00', average_stock_value: '0.00', turnover: null, unvalued_stock_item_count: 0, slow_movers: [] },
}

const WATCHED = /\/api\/(vehicles\/pickerl-due|vehicle-stock\/reports\/stock-age|reports\/workshop-kpis|tyre-sets\/prepare|dashboard-widgets|inventory)/

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const STOCK_AGE_BODY = { data: [], summary: { over_90_count: 7, over_90_cost_basis: '1000.00' }, meta: { total: 7 } }

/**
 * Console errors, page errors, error responses and failed requests of the watched endpoints. The route that hangs on
 * purpose is aborted by the client timeout, so its failed request is expected and passed in `hung`.
 */
function trackErrors(page: Page, hung: RegExp[] = []): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400 && WATCHED.test(response.url())) errors.push(`${response.status()} ${response.url()}`)
  })
  page.on('requestfailed', (request) => {
    if (WATCHED.test(request.url()) && !hung.some((pattern) => pattern.test(request.url()))) errors.push(`failed ${request.url()}`)
  })
  return errors
}

/** Everything else the dashboard loads answers normally, so the only failing requests are the hung ones. */
async function mockDashboardData(page: Page) {
  const answers: Array<[string, unknown]> = [
    ['/api/inventory', { data: [], meta: { total: 0 } }],
    ['/api/dashboard-widgets', { data: [] }],
    ['/api/vehicles/pickerl-due', { data: [], meta: { total: 0 } }],
    ['/api/vehicle-stock/reports/stock-age', STOCK_AGE_BODY],
    ['/api/reports/workshop-kpis', KPI_REPORT],
    ['/api/tyre-sets/prepare', { items: [], targetDate: '2026-12-12' }],
  ]
  for (const [path, body] of answers) await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
}

/** Routes stay unanswered while `hang.on` is true, then answer with the given body. */
async function hangThenFulfil(page: Page, path: string | RegExp, body: unknown, hang = { on: true }) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (hang.on) return new Promise<void>(() => undefined)
    return route.fulfill(json(body))
  })
  return hang
}

/** The error and its retry button must be inside the screenshot, not below the fold. */
async function attachInView(page: Page, testInfo: TestInfo, name: string, target: Locator) {
  await target.scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const width of [1280, 375]) {
  test(`WHEN the widget list never answers THEN the dashboard shows the error with retry, retry loads it (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = trackErrors(page, [/\/api\/dashboard-widgets/])
    await mockDashboardData(page)
    const hang = await hangThenFulfil(page, '/api/dashboard-widgets', { data: [WIDGET] })
    await new AutoCorePage(page, '').navigate('/dashboard')

    const error = page.getByTestId('dashboard-card-error').filter({ hasText: 'Widgets konnten nicht geladen werden' })
    await expect(error).toBeVisible({ timeout: 30_000 })
    const retry = error.getByRole('button', { name: 'Erneut versuchen' })
    await expect(retry).toBeVisible()
    await attachInView(page, testInfo, `aut2238-widget-list-timeout-de-${width}`, retry)

    hang.on = false
    await retry.click()
    await expect(page.getByRole('heading', { name: 'Lager', exact: true })).toBeVisible()
    await expect(error).toHaveCount(0)
    expect(errors).toEqual([])
    await attachInView(page, testInfo, `aut2238-widget-list-retry-de-${width}`, page.getByRole('heading', { name: 'Lager', exact: true }))
  })
}

test('WHEN the KPI report never answers THEN it shows the timeout error with retry, retry loads the numbers', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const errors = trackErrors(page, [/\/api\/reports\/workshop-kpis/])
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  const hang = await hangThenFulfil(page, /\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/, KPI_REPORT)
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

  const alert = page.getByTestId('dashboard-card-error').filter({ hasText: 'Der Server antwortet nicht' })
  await expect(alert).toBeVisible({ timeout: 30_000 })
  const retry = alert.getByRole('button', { name: 'Erneut versuchen' })
  await expect(retry).toBeVisible()
  await attachInView(page, testInfo, 'aut2238-kpi-report-timeout-de-1280', retry)

  hang.on = false
  await retry.click()
  await expect(page.getByText('Müller').locator('visible=true')).toBeVisible()
  await expect(page.getByTestId('dashboard-card-error')).toHaveCount(0)
  expect(errors).toEqual([])
  await testInfo.attach('aut2238-kpi-report-retry-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the card endpoints never answer THEN the dashboard cards show the error with retry, retry loads the value', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const errors = trackErrors(page, [/\/api\/(vehicles\/pickerl-due|vehicle-stock\/reports\/stock-age|reports\/workshop-kpis|tyre-sets\/prepare)/])
  await mockDashboardData(page)
  const hang = { on: true }
  await hangThenFulfil(page, '/api/vehicles/pickerl-due', { data: [], meta: { total: 5 } }, hang)
  await hangThenFulfil(page, '/api/vehicle-stock/reports/stock-age', STOCK_AGE_BODY, hang)
  await hangThenFulfil(page, '/api/reports/workshop-kpis', KPI_REPORT, hang)
  await hangThenFulfil(page, '/api/tyre-sets/prepare', { items: [], targetDate: '2026-12-12' }, hang)
  await new AutoCorePage(page, '').navigate('/dashboard')

  const stockCard = page.locator('.rounded-xl').filter({ has: page.getByRole('link', { name: /Standzeit/ }) })
  const pickerlCard = page.locator('.rounded-xl').filter({ has: page.getByRole('link', { name: 'Pickerl fällig in 30 Tagen' }) })
  await expect(stockCard.getByTestId('dashboard-card-error')).toBeVisible({ timeout: 30_000 })
  await expect(pickerlCard.getByTestId('dashboard-card-error')).toHaveCount(3)
  await expect(stockCard.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
  await attachInView(page, testInfo, 'aut2238-dashboard-cards-timeout-de-1280', stockCard)

  hang.on = false
  await stockCard.getByRole('button', { name: 'Erneut versuchen' }).click()
  await pickerlCard.getByRole('button', { name: 'Erneut versuchen' }).first().click()
  await expect(stockCard.getByText('7', { exact: true })).toBeVisible()
  await expect(pickerlCard.getByText('5', { exact: true })).toBeVisible()
  await expect(stockCard.getByTestId('dashboard-card-error')).toHaveCount(0)
  expect(errors).toEqual([])
  await attachInView(page, testInfo, 'aut2238-dashboard-cards-retry-de-1280', stockCard)
})
