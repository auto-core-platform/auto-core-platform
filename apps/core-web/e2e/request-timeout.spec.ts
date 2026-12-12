import { test, expect, type Page } from '@playwright/test'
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

/** Console and page errors of the flow; aborted requests are network noise, not application errors. */
function trackErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  return errors
}

/** Routes stay unanswered while `hang.on` is true, then answer with the given body. */
async function hangThenFulfil(page: Page, path: string, body: unknown) {
  const hang = { on: true }
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (hang.on) return new Promise<void>(() => undefined)
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  return hang
}

for (const width of [1280, 375]) {
  test(`WHEN the widget list never answers THEN the dashboard shows the error with retry, retry loads it (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = trackErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0 } }) }),
    )
    const hang = await hangThenFulfil(page, '/api/dashboard-widgets', { data: [WIDGET] })
    await new AutoCorePage(page, '').navigate('/dashboard')

    const error = page.getByTestId('dashboard-card-error').filter({ hasText: 'Widgets konnten nicht geladen werden' })
    await expect(error).toBeVisible({ timeout: 30_000 })
    const retry = error.getByRole('button', { name: 'Erneut versuchen' })
    await expect(retry).toBeVisible()
    await testInfo.attach(`aut2238-widget-list-timeout-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    hang.on = false
    await retry.click()
    await expect(page.getByRole('heading', { name: 'Lager Liste' })).toBeVisible()
    await expect(error).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach(`aut2238-widget-list-retry-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN the KPI report never answers THEN it shows the timeout error with retry, retry loads the numbers', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const errors = trackErrors(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [SITE] }))
  const hang = await hangThenFulfil(page, '/api/reports/workshop-kpis', KPI_REPORT)
  await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')

  const alert = page.getByTestId('dashboard-card-error').filter({ hasText: 'Der Server antwortet nicht' })
  await expect(alert).toBeVisible({ timeout: 30_000 })
  const retry = alert.getByRole('button', { name: 'Erneut versuchen' })
  await expect(retry).toBeVisible()
  await testInfo.attach('aut2238-kpi-report-timeout-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  hang.on = false
  await retry.click()
  await expect(page.getByText('Müller').locator('visible=true')).toBeVisible()
  await expect(alert).toHaveCount(0)
  expect(errors).toEqual([])
  await testInfo.attach('aut2238-kpi-report-retry-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
